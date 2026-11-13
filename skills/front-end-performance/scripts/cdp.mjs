// A Chrome DevTools Protocol client with no dependencies. It needs Node 22 or later for
// the global `WebSocket`. It connects to any Chromium page that has remote debugging on:
// Chrome started with `--remote-debugging-port=9222`, or an Android WebView behind
// `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>`.
//
// As a command, with the port in `CDP_PORT` (default 9222):
//   node cdp.mjs eval '<expression>'          evaluate, await a promise, print the value
//   node cdp.mjs run <file.js>                the same, with the expression in a file
//   node cdp.mjs trace <out.json> <file.js>   record a trace while the expression runs
//
// As a module: `const page = await connect()` gives `send`, `evaluate`, `trace`, `close`.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DEFAULT_PORT = 9222,
      PROFILER_SETTLE_MS = 800;

export const sleep = (ms) => { return new Promise((resolve) => { setTimeout(resolve, ms); }); };

export async function connect(port = process.env.CDP_PORT || DEFAULT_PORT) {
   const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(),
         page = targets.find((target) => { return target.type === 'page'; }),
         ws = new WebSocket(page.webSocketDebuggerUrl),
         pending = new Map(),
         listeners = new Set();

   let nextID = 1;

   await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
   });

   ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);

      if (msg.id && pending.has(msg.id)) {
         const { resolve, reject } = pending.get(msg.id);

         pending.delete(msg.id);

         if (msg.error) {
            reject(new Error(JSON.stringify(msg.error)));
         } else {
            resolve(msg.result);
         }
         return;
      }

      for (const listener of listeners) {
         listener(msg);
      }
   };

   function send(method, params = {}) {
      const id = nextID;

      nextID += 1;

      return new Promise((resolve, reject) => {
         pending.set(id, { resolve, reject });
         ws.send(JSON.stringify({ id, method, params }));
      });
   }

   /** Evaluates `expression` in the page. A promise is awaited. */
   async function evaluate(expression) {
      const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });

      if (response.exceptionDetails) {
         throw new Error(JSON.stringify(response.exceptionDetails).slice(0, 600));
      }

      return response.result.value;
   }

   /**
    * Records a trace while `fn` runs and writes it to `outFile` in the format that the
    * DevTools Performance panel and `trace-summary.mjs` read. `extra` adds categories,
    * for example `disabled-by-default-devtools.timeline.invalidationTracking`.
    */
   async function trace(outFile, fn, { cpuProfile = true, extra = [] } = {}) {
      const events = [],
            cpuCategories = cpuProfile ? [ 'v8.execute', 'disabled-by-default-v8.cpu_profiler' ] : [];

      let finish;

      const complete = new Promise((resolve) => { finish = resolve; });

      const listener = (msg) => {
         if (msg.method === 'Tracing.dataCollected') {
            events.push(...msg.params.value);
         }
         if (msg.method === 'Tracing.tracingComplete') {
            finish();
         }
      };

      listeners.add(listener);

      await send('Tracing.start', {
         transferMode: 'ReportEvents',
         traceConfig: {
            includedCategories: [ 'devtools.timeline', 'disabled-by-default-devtools.timeline', ...cpuCategories, ...extra ],
         },
      });

      // The first script that runs after the CPU profiler starts runs slower. This
      // script takes that cost, so the scenario does not.
      await evaluate('void 0');
      await sleep(PROFILER_SETTLE_MS);

      const value = await fn();

      await send('Tracing.end');
      await complete;
      listeners.delete(listener);
      writeFileSync(outFile, JSON.stringify({ traceEvents: events }));

      return { value, events: events.length };
   }

   return { send, evaluate, trace, close: () => { ws.close(); } };
}

async function main([ command, first, second ]) {
   const page = await connect();

   if (command === 'eval') {
      console.log(JSON.stringify(await page.evaluate(first), null, 1));
   } else if (command === 'run') {
      console.log(JSON.stringify(await page.evaluate(readFileSync(first, 'utf8')), null, 1));
   } else if (command === 'trace') {
      const script = readFileSync(second, 'utf8');

      console.log(JSON.stringify(await page.trace(first, () => { return page.evaluate(script); }), null, 1));
   } else {
      console.error('usage: node cdp.mjs eval <expression> | run <file.js> | trace <out.json> <file.js>');
      process.exitCode = 1;
   }

   page.close();
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
   await main(process.argv.slice(2));
}
