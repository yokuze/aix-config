#!/usr/bin/env node
// Records one profiling run into .perf/runs/<time>[-label]/:
//
// * web.jsonl: raw records that collector.js posts from the webview
// * proc.jsonl: CPU and memory samples of the app and its WebKit helper processes (macOS,
//   only with --app)
//
// Usage: node .perf/record.mjs [--label name] [--app regex] [--cache-marker text]...
//                              [--interval seconds] [--port 47600]
//
// --app matches the end of the app's executable path, for example 'my-app|My App'.
// --cache-marker is a path fragment that only the app's WebKit helpers open, for example
// the bundle identifier 'com.example.myapp'. Pass it once per fragment.
// Stop with Ctrl-C. See README.md.
import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const OPTIONS = {
   label: { type: 'string' },
   app: { type: 'string' },
   'cache-marker': { type: 'string', multiple: true, default: [] },
   interval: { type: 'string', default: '1' },
   port: { type: 'string', default: '47600' },
};

const HERE = dirname(fileURLToPath(import.meta.url)),
      DISCOVERY_INTERVAL_MS = 15000,
      MAX_OUTPUT_BYTES = 16 * 1024 * 1024,
      GPU_START_WINDOW_MS = 60000,
      run = promisify(execFile),
      args = parseArgs({ options: OPTIONS }).values,
      APP_CACHE_MARKERS = args['cache-marker'],
      APP_EXECUTABLE = args.app ? new RegExp(`/(${args.app})$`) : null,
      stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19),
      runDir = join(HERE, 'runs', args.label ? `${stamp}-${args.label}` : stamp),
      webFile = join(runDir, 'web.jsonl'),
      procFile = join(runDir, 'proc.jsonl');

mkdirSync(runDir, { recursive: true });

function appendRecords(file, records) {
   if (records.length) {
      appendFileSync(file, records.map((r) => { return JSON.stringify(r); }).join('\n') + '\n');
   }
}

// Sink ------------------------------------------------------------------------------
let webRecordCount = 0;

const server = createServer((req, res) => {
   const url = new URL(req.url, 'http://localhost'),
         // Chrome's Private Network Access asks for the last header before a public
         // https page can post to 127.0.0.1.
         headers = {
            'access-control-allow-origin': '*',
            'access-control-allow-private-network': 'true',
            'cache-control': 'no-store',
         };

   if (url.pathname === '/collector.js') {
      res.writeHead(200, { ...headers, 'content-type': 'text/javascript' });
      res.end(readFileSync(join(HERE, 'collector.js')));
      return;
   }
   if (url.pathname === '/mark') {
      appendRecords(webFile, [ { type: 'mark', label: url.searchParams.get('label') || 'mark', start: Date.now(), source: 'cli' } ]);
      res.writeHead(204, headers);
      res.end();
      return;
   }
   if (url.pathname === '/ingest' && req.method === 'POST') {
      let body = '';

      req.setEncoding('utf8');
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
         const source = JSON.stringify(url.searchParams.get('source') || 'unknown'),
               lines = body.split('\n').filter(Boolean).map((line) => { return `${line.slice(0, -1)},"source":${source}}`; });

         webRecordCount += lines.length;
         appendFileSync(webFile, lines.join('\n') + '\n');
         res.writeHead(204, headers);
         res.end();
      });
      return;
   }
   res.writeHead(req.method === 'OPTIONS' ? 204 : 404, headers);
   res.end();
});

server.listen(Number(args.port), '127.0.0.1');

// Process sampler -------------------------------------------------------------------
// WebKit runs the webview in launchd-owned XPC processes, so `ps` does not show them as
// children of the app. The Networking and WebContent processes open files in the app's
// cache directory, which identifies them. The GPU process opens none of those files, so
// it is matched by a start time near the app's other helpers.
const helpers = new Map();

let tracked = new Map(),
    top = null;

async function listProcesses() {
   const { stdout } = await run('ps', [ '-axo', 'pid=,lstart=,comm=' ], { maxBuffer: MAX_OUTPUT_BYTES });

   return stdout.split('\n').filter(Boolean).map((line) => {
      const parts = line.trim().split(/\s+/),
            command = parts.slice(6).join(' ');

      return { pid: Number(parts[0]), started: Date.parse(parts.slice(1, 6).join(' ')), command };
   });
}

async function opensAppCache(pid) {
   try {
      const { stdout } = await run('lsof', [ '-p', String(pid), '-Fn' ], { maxBuffer: MAX_OUTPUT_BYTES });

      return APP_CACHE_MARKERS.some((m) => { return stdout.includes(m); });
   } catch(_e) {
      return false;
   }
}

async function discover() {
   if (!APP_EXECUTABLE) {
      return new Map();
   }

   const processes = await listProcesses(),
         app = processes.find((p) => { return APP_EXECUTABLE.test(p.command); }),
         next = new Map();

   if (!app) {
      return next;
   }
   next.set(app.pid, 'app');

   const webkit = processes.filter((p) => { return p.command.includes('com.apple.WebKit.') && p.started >= app.started; });

   for (const p of webkit) {
      if (!helpers.has(p.pid)) {
         helpers.set(p.pid, await opensAppCache(p.pid));
      }
   }

   const owned = webkit.filter((p) => { return helpers.get(p.pid); }),
         ownedStarts = owned.map((p) => { return p.started; });

   webkit.forEach((p) => {
      const role = p.command.split('com.apple.WebKit.').pop(),
            nearOwned = ownedStarts.some((s) => { return Math.abs(s - p.started) <= GPU_START_WINDOW_MS; });

      if (helpers.get(p.pid) || (role === 'GPU' && nearOwned)) {
         next.set(p.pid, `WebKit.${role}`);
      }
   });
   return next;
}

function parseMegabytes(value) {
   const match = /^([\d.]+)([BKMG])/.exec(value),
         scale = { B: 1 / (1024 * 1024), K: 1 / 1024, M: 1, G: 1024 };

   return match ? Number(match[1]) * scale[match[2]] : undefined;
}

function startTop() {
   const pids = [ ...tracked.keys() ].flatMap((pid) => { return [ '-pid', String(pid) ]; });

   let sample = 0,
       pending = '';

   top = spawn('top', [ '-l', '0', '-s', args.interval, '-stats', 'pid,cpu,mem,th', ...pids ]);
   top.stdout.setEncoding('utf8');
   top.stdout.on('data', (chunk) => {
      const lines = (pending + chunk).split('\n'),
            records = [];

      pending = lines.pop();
      lines.forEach((line) => {
         if (line.startsWith('Processes:')) {
            sample += 1;
            return;
         }

         const row = /^(\d+)\s+([\d.]+)\s+(\S+)\s+(\d+)/.exec(line.trim()),
               pid = row && Number(row[1]);

         // top reports 0 %CPU in its first sample. It has no earlier sample to diff.
         if (row && sample > 1 && tracked.has(pid)) {
            records.push({
               type: 'proc',
               start: Date.now(),
               pid,
               role: tracked.get(pid),
               cpu: Number(row[2]),
               memMB: parseMegabytes(row[3]),
               threads: Number(row[4]),
            });
         }
      });
      appendRecords(procFile, records);
   });
}

function stopTop() {
   if (top) {
      top.kill();
      top = null;
   }
}

async function refreshProcesses() {
   const next = await discover(),
         changed = next.size !== tracked.size || [ ...next.keys() ].some((pid) => { return !tracked.has(pid); });

   if (!changed) {
      return;
   }
   tracked = next;
   stopTop();
   appendRecords(procFile, [ { type: 'procs', start: Date.now(), processes: Object.fromEntries(tracked) } ]);
   console.log('Sampling processes:', tracked.size ? Object.fromEntries(tracked) : 'none (is the app running?)');
   if (tracked.size) {
      startTop();
   }
}

const discoveryTimer = APP_EXECUTABLE ? setInterval(refreshProcesses, DISCOVERY_INTERVAL_MS) : undefined;

if (APP_EXECUTABLE) {
   await refreshProcesses();
} else {
   console.log('No --app. Process sampling is off.');
}

console.log(`Run directory: ${runDir}`);
console.log(`Sink: http://127.0.0.1:${args.port} (collector at /collector.js, marks at /mark?label=...)`);
console.log('Press Ctrl-C to stop.');

function stop() {
   clearInterval(discoveryTimer);
   stopTop();
   server.close();
   console.log(`\nStopped. ${webRecordCount} web records. Report: node .perf/report.mjs ${runDir}`);
   process.exit(0);
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
