#!/usr/bin/env node
// Prints stats for one run that record.mjs wrote. Reads only the raw files.
//
// Usage: node .perf/report.mjs [runDir] [--from markLabel] [--to markLabel] [--top 25]
// runDir defaults to the newest directory in .perf/runs.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const OPTIONS = {
   from: { type: 'string' },
   to: { type: 'string' },
   top: { type: 'string', default: '25' },
   source: { type: 'string' },
};

const HERE = dirname(fileURLToPath(import.meta.url)),
      LONG_FRAME_MS = 50,
      MAX_COLUMN_WIDTH = 70,
      MS_PER_SECOND = 1000,
      BYTES_PER_KB = 1024,
      { values: args, positionals } = parseArgs({ options: OPTIONS, allowPositionals: true }),
      top = Number(args.top),
      runsDir = join(HERE, 'runs'),
      runDir = positionals[0] || join(runsDir, readdirSync(runsDir).sort().pop());

function readRecords(file) {
   if (!existsSync(file)) {
      return [];
   }
   return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => { return JSON.parse(line); });
}

// Stats and formatting ---------------------------------------------------------------------
function percentile(sorted, p) {
   return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function stats(values) {
   const sorted = values.filter(Number.isFinite).sort((a, b) => { return a - b; }),
         total = sorted.reduce((memo, v) => { return memo + v; }, 0);

   if (!sorted.length) {
      return { count: 0 };
   }
   return {
      count: sorted.length,
      total,
      avg: total / sorted.length,
      min: sorted[0],
      p50: percentile(sorted, 50),
      p90: percentile(sorted, 90),
      max: sorted[sorted.length - 1],
   };
}

function fmt(value, digits = 1) {
   if (value === undefined || value === null || Number.isNaN(value)) {
      return '-';
   }
   return typeof value === 'number' ? value.toFixed(Number.isInteger(value) ? 0 : digits) : String(value);
}

function groupBy(items, keyOf) {
   return items.reduce((memo, item) => {
      const key = keyOf(item);

      memo.set(key, [ ...(memo.get(key) || []), item ]);
      return memo;
   }, new Map());
}

function printTable(title, columns, rows) {
   console.log(`\n## ${title}\n`);
   if (!rows.length) {
      console.log('(none)');
      return;
   }

   const cells = rows.map((row) => { return columns.map((c) => { return fmt(row[c.key], c.digits).slice(0, MAX_COLUMN_WIDTH); }); }),
         widths = columns.map((c, i) => { return Math.max(c.label.length, ...cells.map((r) => { return r[i].length; })); }),
         line = (values) => {
            return values.map((v, i) => { return columns[i].left ? v.padEnd(widths[i]) : v.padStart(widths[i]); }).join('  ');
         };

   console.log(line(columns.map((c) => { return c.label; })));
   console.log(widths.map((w) => { return '-'.repeat(w); }).join('  '));
   cells.forEach((r) => { console.log(line(r)); });
}

function durationRow(key, durations, extra = {}) {
   const s = stats(durations);

   return { key, count: s.count, total: s.total, avg: s.avg, best: s.min, p50: s.p50, p90: s.p90, worst: s.max, ...extra };
}

const DURATION_COLUMNS = [
   { key: 'count', label: 'count' },
   { key: 'total', label: 'total ms', digits: 0 },
   { key: 'avg', label: 'avg ms' },
   { key: 'best', label: 'best ms' },
   { key: 'p50', label: 'p50 ms' },
   { key: 'p90', label: 'p90 ms' },
   { key: 'worst', label: 'worst ms' },
];

function byTotalDesc(a, b) {
   return b.total - a.total;
}

// Load and window the run ------------------------------------------------------------------
// Each page load that posts to the sink is one source. By default the report reads the
// source with the most records. Marks from the command line apply to every source.
const webRecords = readRecords(join(runDir, 'web.jsonl')),
      sourceCounts = [ ...groupBy(webRecords.filter((r) => { return r.source !== 'cli'; }), (r) => { return r.source; }) ]
         .map(([ id, list ]) => { return { id, count: list.length, meta: list.find((r) => { return r.type === 'meta'; }) }; })
         .sort((a, b) => { return b.count - a.count; }),
      source = args.source || (sourceCounts[0] && sourceCounts[0].id),
      allWeb = webRecords.filter((r) => { return r.source === 'cli' || r.source === source; }),
      allProc = readRecords(join(runDir, 'proc.jsonl')),
      marks = allWeb.filter((r) => { return r.type === 'mark'; }),
      findMark = (label) => { return marks.find((m) => { return m.label === label; }); },
      fromMark = args.from && findMark(args.from),
      toMark = args.to && findMark(args.to);

if ((args.from && !fromMark) || (args.to && !toMark)) {
   throw new Error(`Mark not found. Marks in this run: ${marks.map((m) => { return m.label; }).join(', ') || 'none'}`);
}

const windowStart = fromMark ? fromMark.start : -Infinity,
      windowEnd = toMark ? toMark.start : Infinity,
      inWindow = (t) => { return t >= windowStart && t <= windowEnd; },
      web = allWeb.filter((r) => { return r.type === 'frames' || inWindow(r.start); }),
      proc = allProc.filter((r) => { return r.type === 'proc' && inWindow(r.start); }),
      ofType = (type) => { return web.filter((r) => { return r.type === type; }); },
      timed = web.filter((r) => { return Number.isFinite(r.start); }),
      firstMeta = allWeb.find((r) => { return r.type === 'meta'; }),
      firstSample = proc.length ? proc[0].start : Infinity,
      // Records the collector found in the browser's buffers when it started have earlier
      // times. They appear in the tables with negative offsets.
      runStart = fromMark ? fromMark.start : Math.min(firstMeta ? firstMeta.start : Infinity, firstSample),
      offset = (t) => { return `${((t - runStart) / MS_PER_SECOND).toFixed(1)}s`; };

// Visibility: browsers produce no frames while the window or tab is hidden.
const visibility = ofType('visibility').sort((a, b) => { return a.start - b.start; }),
      hiddenIntervals = visibility.flatMap((v, i) => {
         const next = visibility[i + 1];

         return v.state === 'hidden' ? [ [ v.start, next ? next.start : Infinity ] ] : [];
      }),
      isHiddenDuring = (a, b) => { return hiddenIntervals.some(([ s, e ]) => { return s < b && e > a; }); };

// Frames -----------------------------------------------------------------------------------
// Each frame has the collector's own main-thread time since the previous frame.
const frameBatches = allWeb.filter((r) => { return r.type === 'frames'; }),
      frameTimes = frameBatches.flatMap((r) => { return r.times; }),
      frameCollectorMS = frameBatches.flatMap((r) => { return r.collectorMS || r.times.map(() => { return 0; }); }),
      frames = frameTimes.slice(1)
         .map((t, i) => { return { start: frameTimes[i], end: t, dt: t - frameTimes[i], collector: frameCollectorMS[i + 1] }; })
         .filter((f) => { return inWindow(f.end) && !isHiddenDuring(f.start, f.end); }),
      // WebKit timestamps have 1 ms resolution, so one frame reads as 8 or 9 ms at 120 Hz.
      // The mean of the normal frames is accurate, and the median is not.
      medianDT = stats(frames.map((f) => { return f.dt; })).p50,
      refreshMS = stats(frames.filter((f) => { return f.dt < medianDT * 1.5; }).map((f) => { return f.dt; })).avg,
      droppedIn = (f) => { return Math.max(0, Math.round(f.dt / refreshMS) - 1); };

function framesBetween(start, end) {
   return frames.filter((f) => { return f.end > start && f.start < end; });
}

// Summary ----------------------------------------------------------------------------------
const runEnd = Math.max(...timed.map((r) => { return r.start; }), ...proc.map((r) => { return r.start; })),
      hiddenMS = hiddenIntervals.reduce((memo, [ s, e ]) => { return memo + Math.max(0, Math.min(e, runEnd) - Math.max(s, runStart)); }, 0),
      meta = firstMeta;

console.log(`# Performance report: ${runDir}\n`);
if (sourceCounts.length > 1) {
   console.log(`Sources (pick one with --source):`);
   sourceCounts.forEach((c) => {
      console.log(`  ${c.id === source ? '*' : ' '} ${c.id}: ${c.count} records, ${c.meta ? c.meta.url : 'no meta record'}`);
   });
}
console.log(`Window: ${args.from || 'start'} to ${args.to || 'end'}, ${fmt((runEnd - runStart) / MS_PER_SECOND)} s`);
if (meta) {
   console.log(`Viewport: ${meta.viewport} @${meta.devicePixelRatio}x, collector injected ${meta.injectedDuringLoad ? 'during page load' : 'after page load'}`);
}
if (hiddenMS > 0) {
   console.log(`Window hidden for ${fmt(hiddenMS / MS_PER_SECOND)} s. Browsers pause frames and throttle timers while hidden.`);
}
console.log(`Marks: ${marks.map((m) => { return `${m.label} @${offset(m.start)}`; }).join(', ') || 'none'}`);
web.filter((r) => { return r.type === 'warning'; }).forEach((r) => { console.log(`Warning: ${r.message}`); });

const frameStats = stats(frames.map((f) => { return f.dt; })),
      longFrames = frames.filter((f) => { return f.dt >= LONG_FRAME_MS; });

console.log(`\n## Frames (main thread, requestAnimationFrame)\n`);
if (frames.length) {
   console.log(`Refresh interval ${fmt(refreshMS, 2)} ms (${fmt(MS_PER_SECOND / refreshMS)} Hz), ${frames.length} frames`);
   console.log(`Frame ms: avg ${fmt(frameStats.avg)}, p90 ${fmt(frameStats.p90)}, worst ${fmt(frameStats.max)}`);
   console.log(`Dropped frames: ${frames.reduce((memo, f) => { return memo + droppedIn(f); }, 0)}, long frames (>= ${LONG_FRAME_MS} ms): ${longFrames.length}`);
} else {
   console.log('(no frames: the window was hidden or the collector was not running)');
}

// Context for a time range: what the app did while a long frame ran.
const activity = [ ...ofType('ipc'), ...ofType('event'), ...ofType('callback'), ...ofType('input') ];

function overlapping(start, end) {
   return activity
      .filter((r) => { return r.start < end && (r.end || r.start) > start; })
      .map((r) => { return r.type === 'ipc' ? r.cmd : `${r.type}:${r.name}`; });
}

function routeAt(t) {
   const route = ofType('route').filter((r) => { return r.start <= t; }).pop();

   return route ? route.path : '';
}

printTable(
   `Longest frames (top ${top})`,
   [
      { key: 'at', label: 'at' },
      { key: 'dt', label: 'ms' },
      { key: 'collector', label: 'collector ms' },
      { key: 'dropped', label: 'dropped' },
      { key: 'route', label: 'route', left: true },
      { key: 'during', label: 'IPC/events/input in flight', left: true },
   ],
   [ ...frames ].sort((a, b) => { return b.dt - a.dt; }).slice(0, top).map((f) => {
      return { at: offset(f.end), dt: f.dt, collector: f.collector, dropped: droppedIn(f), route: routeAt(f.end), during: [ ...new Set(overlapping(f.start, f.end)) ].join(', ') };
   })
);

// Animations -------------------------------------------------------------------------------
const animations = ofType('anim').map((a) => {
   const inside = framesBetween(a.start, a.end),
         span = inside.reduce((memo, f) => { return memo + f.dt; }, 0);

   return { ...a, frames: inside, fps: inside.length > 1 ? (inside.length * MS_PER_SECOND) / span : undefined };
});

printTable(
   'Transitions, animations, and scrolls (per key; fps is per instance)',
   [
      { key: 'key', label: 'kind / name / target', left: true },
      { key: 'count', label: 'count' },
      { key: 'avgMS', label: 'avg dur ms' },
      { key: 'fpsAvg', label: 'fps avg' },
      { key: 'fpsBest', label: 'fps best' },
      { key: 'fpsWorst', label: 'fps worst' },
      { key: 'frameP90', label: 'frame p90 ms' },
      { key: 'frameWorst', label: 'frame worst ms' },
      { key: 'dropped', label: 'dropped' },
   ],
   [ ...groupBy(animations, (a) => { return `${a.kind} ${a.name} ${a.target}`; }) ].map(([ key, list ]) => {
      const fps = stats(list.map((a) => { return a.fps; })),
            dts = stats(list.flatMap((a) => { return a.frames.map((f) => { return f.dt; }); }));

      return {
         key,
         count: list.length,
         avgMS: stats(list.map((a) => { return a.end - a.start; })).avg,
         fpsAvg: fps.avg,
         fpsBest: fps.max,
         fpsWorst: fps.min,
         frameP90: dts.p90,
         frameWorst: dts.max,
         dropped: list.reduce((memo, a) => { return memo + a.frames.reduce((m, f) => { return m + droppedIn(f); }, 0); }, 0),
      };
   }).sort((a, b) => { return (b.dropped - a.dropped) || (b.count - a.count); }).slice(0, top)
);

// IPC --------------------------------------------------------------------------------------
const ipc = ofType('ipc').filter((r) => { return r.cmd !== 'plugin:mcp-bridge|script_result'; });

function ipcKey(r) {
   if (r.cmd === 'plugin:http-client|fetch' && r.detail) {
      const [ method, url ] = r.detail.split(' ');

      return `http ${method} ${url.split('?')[0]}`;
   }
   return r.cmd;
}

printTable(
   'IPC commands (round trip from fetch to callback; http-client calls grouped by URL)',
   [
      { key: 'key', label: 'command', left: true },
      ...DURATION_COLUMNS,
      { key: 'rust', label: 'avg until response ms' },
      { key: 'reqKB', label: 'avg req KB' },
      { key: 'resKB', label: 'avg res KB' },
      { key: 'errors', label: 'errors' },
   ],
   [ ...groupBy(ipc, ipcKey) ].map(([ key, list ]) => {
      return durationRow(key, list.map((r) => { return (r.end || r.responded) - r.start; }), {
         rust: stats(list.map((r) => { return r.responded - r.start; })).avg,
         reqKB: stats(list.map((r) => { return r.reqBytes / BYTES_PER_KB; })).avg,
         resKB: stats(list.map((r) => { return r.resBytes / BYTES_PER_KB; })).avg,
         errors: list.filter((r) => { return r.ok === false || r.fetchError; }).length,
      });
   }).sort(byTotalDesc).slice(0, top)
);

// Calls with the same command and the same arguments. Needs `__PERF_OPTIONS__.ipcArgs`,
// except for http-client and event commands, which always record their detail.
printTable(
   `Repeated IPC calls with identical arguments (top ${top})`,
   [
      { key: 'key', label: 'command and arguments', left: true },
      { key: 'count', label: 'count' },
      { key: 'total', label: 'total ms', digits: 0 },
      { key: 'within1s', label: 'repeats within 1 s' },
   ],
   [ ...groupBy(ipc.filter((r) => { return r.detail; }), (r) => { return `${r.cmd} ${r.detail}`; }) ]
      .filter(([ , list ]) => { return list.length > 1; })
      .map(([ key, list ]) => {
         const sorted = [ ...list ].sort((a, b) => { return a.start - b.start; });

         return {
            key,
            count: list.length,
            total: list.reduce((memo, r) => { return memo + ((r.end || r.responded) - r.start); }, 0),
            within1s: sorted.slice(1).filter((r, i) => { return r.start - sorted[i].start < MS_PER_SECOND; }).length,
         };
      })
      .sort((a, b) => { return b.count - a.count; })
      .slice(0, top)
);

// Events -----------------------------------------------------------------------------------
printTable(
   'Tauri events and channel messages (JS handler time)',
   [ { key: 'key', label: 'event', left: true }, ...DURATION_COLUMNS ],
   [ ...groupBy([ ...ofType('event'), ...ofType('callback') ], (r) => { return `${r.type} ${r.name}`; }) ]
      .map(([ key, list ]) => { return durationRow(key, list.map((r) => { return r.end - r.start; })); })
      .sort(byTotalDesc).slice(0, top)
);

// Network resources ------------------------------------------------------------------------
const resources = ofType('resource'),
      originOf = (r) => { return `${r.initiator} ${new URL(r.name).origin}`; };

printTable(
   'Network resources by initiator and origin',
   [
      { key: 'key', label: 'initiator / origin', left: true },
      ...DURATION_COLUMNS,
      { key: 'kb', label: 'total body KB', digits: 0 },
   ],
   [ ...groupBy(resources, originOf) ].map(([ key, list ]) => {
      return durationRow(key, list.map((r) => { return r.end - r.start; }), {
         kb: list.reduce((memo, r) => { return memo + (r.bodySize || 0); }, 0) / BYTES_PER_KB,
      });
   }).sort(byTotalDesc)
);

printTable(
   `Repeated resource URLs (requested 2+ times, top ${top})`,
   [ { key: 'key', label: 'url', left: true }, ...DURATION_COLUMNS ],
   [ ...groupBy(resources, (r) => { return r.name; }) ]
      .filter(([ , list ]) => { return list.length > 1; })
      .map(([ key, list ]) => { return durationRow(key, list.map((r) => { return r.end - r.start; })); })
      .sort((a, b) => { return b.count - a.count; }).slice(0, top)
);

// Input latency ----------------------------------------------------------------------------
printTable(
   'Input latency (Event Timing: input to next paint, entries >= 16 ms)',
   [
      { key: 'key', label: 'event', left: true },
      ...DURATION_COLUMNS,
      { key: 'processing', label: 'avg handler ms' },
      { key: 'worstTarget', label: 'worst target', left: true },
   ],
   [ ...groupBy(ofType('input'), (r) => { return r.name; }) ].map(([ key, list ]) => {
      const worst = list.reduce((a, b) => { return (b.end - b.start > a.end - a.start ? b : a); });

      return durationRow(key, list.map((r) => { return r.end - r.start; }), {
         processing: stats(list.map((r) => { return r.processing; })).avg,
         worstTarget: worst.target,
      });
   }).sort(byTotalDesc)
);

// Views ------------------------------------------------------------------------------------
// A view is the time between one route change or mark and the next.
const boundaries = [ ...ofType('route'), ...marks.filter((m) => { return inWindow(m.start); }) ]
   .sort((a, b) => { return a.start - b.start; })
   // The app calls replaceState many times with the same path, so collapse those repeats.
   .filter((b, i, list) => {
      const previous = list[i - 1];

      return b.type === 'mark' || !previous || previous.type === 'mark' || previous.path !== b.path;
   });

printTable(
   'Activity per view (route changes and marks split the timeline)',
   [
      { key: 'at', label: 'at' },
      { key: 'label', label: 'route or mark', left: true },
      { key: 'seconds', label: 's' },
      { key: 'ipc', label: 'IPC' },
      { key: 'http', label: 'http-client' },
      { key: 'resources', label: 'resources' },
      { key: 'events', label: 'events' },
      { key: 'ipcMS', label: 'IPC total ms', digits: 0 },
      { key: 'longFrames', label: 'long frames' },
   ],
   boundaries.map((b, i) => {
      const end = boundaries[i + 1] ? boundaries[i + 1].start : runEnd,
            within = (r) => { return r.start >= b.start && r.start < end; },
            viewIPC = ipc.filter(within);

      return {
         at: offset(b.start),
         label: b.type === 'mark' ? `[mark] ${b.label}` : `${b.how} ${b.path}`,
         seconds: (end - b.start) / MS_PER_SECOND,
         ipc: viewIPC.length,
         http: viewIPC.filter((r) => { return r.cmd === 'plugin:http-client|fetch'; }).length,
         resources: resources.filter(within).length,
         events: ofType('event').filter(within).length,
         ipcMS: viewIPC.reduce((memo, r) => { return memo + ((r.end || r.responded) - r.start); }, 0),
         longFrames: longFrames.filter((f) => { return f.end >= b.start && f.end < end; }).length,
      };
   })
);

// Processes --------------------------------------------------------------------------------
printTable(
   'CPU and memory per process (top samples; CPU 100 = one core)',
   [
      { key: 'key', label: 'process', left: true },
      { key: 'samples', label: 'samples' },
      { key: 'cpuAvg', label: 'cpu avg %' },
      { key: 'cpuP90', label: 'cpu p90 %' },
      { key: 'cpuMax', label: 'cpu max %' },
      { key: 'memFirst', label: 'mem first MB' },
      { key: 'memAvg', label: 'mem avg MB' },
      { key: 'memMax', label: 'mem max MB' },
      { key: 'memLast', label: 'mem last MB' },
      { key: 'threads', label: 'threads max' },
   ],
   [ ...groupBy(proc, (r) => { return `${r.role} (${r.pid})`; }) ].map(([ key, list ]) => {
      const cpu = stats(list.map((r) => { return r.cpu; })),
            mem = stats(list.map((r) => { return r.memMB; }));

      return {
         key,
         samples: list.length,
         cpuAvg: cpu.avg,
         cpuP90: cpu.p90,
         cpuMax: cpu.max,
         memFirst: list[0].memMB,
         memAvg: mem.avg,
         memMax: mem.max,
         memLast: list[list.length - 1].memMB,
         threads: stats(list.map((r) => { return r.threads; })).max,
      };
   })
);

const dom = stats(ofType('dom').map((r) => { return r.nodes; }));

// Collector overhead ---------------------------------------------------------------------
const overhead = ofType('overhead'),
      areas = overhead.length ? Object.keys(overhead[0].ms) : [],
      collectorTotal = overhead.reduce((memo, r) => { return memo + Object.values(r.ms).reduce((m, v) => { return m + v; }, 0); }, 0),
      recorded = overhead.length;

printTable(
   'Collector overhead (main-thread ms the collector itself used, per 1 s sample)',
   [
      { key: 'key', label: 'area', left: true },
      { key: 'total', label: 'total ms' },
      { key: 'avg', label: 'avg ms/s', digits: 2 },
      { key: 'p90', label: 'p90 ms/s' },
      { key: 'worst', label: 'worst ms/s' },
   ],
   [ ...areas.map((area) => {
      const s = stats(overhead.map((r) => { return r.ms[area]; }));

      return { key: area, total: s.total, avg: s.avg, p90: s.p90, worst: s.max };
   }), { key: 'all', total: collectorTotal, avg: recorded ? collectorTotal / recorded : undefined } ]
);
if (recorded) {
   console.log(`\nThe collector used ${fmt((collectorTotal / (recorded * MS_PER_SECOND)) * 100, 2)}% of main-thread time over ${recorded} s.`);
   if (frames.length) {
      const inFrames = frames.reduce((memo, f) => { return memo + (f.collector || 0); }, 0),
            frameTotal = frames.reduce((memo, f) => { return memo + f.dt; }, 0);

      console.log(`Inside visible frames: ${fmt(inFrames, 0)} ms of ${fmt(frameTotal, 0)} ms (${fmt((inFrames / frameTotal) * 100, 2)}%).`);
   }
}

console.log(`\nDOM elements: min ${fmt(dom.min)}, avg ${fmt(dom.avg, 0)}, max ${fmt(dom.max)}`);
