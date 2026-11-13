// node trace-summary.mjs <trace.json> [--top=N]
// Summarizes renderer main-thread work in a Chrome trace: totals per event name, long tasks,
// frame statistics, and top self-time JS functions from the embedded CPU profile.
import { readFileSync } from 'node:fs';

const file = process.argv[2],
      topN = Number((process.argv.find((a) => { return a.startsWith('--top='); }) || '--top=25').split('=')[1]),
      { traceEvents: events } = JSON.parse(readFileSync(file, 'utf8'));

const threadNames = new Map();

events.forEach((e) => {
   if (e.ph === 'M' && e.name === 'thread_name') {
      threadNames.set(`${e.pid}:${e.tid}`, e.args.name);
   }
});

// The renderer main thread is the CrRendererMain thread with the most events.
const counts = new Map();

events.forEach((e) => {
   const key = `${e.pid}:${e.tid}`;

   if (threadNames.get(key) === 'CrRendererMain') {
      counts.set(key, (counts.get(key) || 0) + 1);
   }
});

const mainKey = [ ...counts.entries() ].sort((a, b) => { return b[1] - a[1]; })[0]?.[0],
      main = events.filter((e) => { return `${e.pid}:${e.tid}` === mainKey && e.ph === 'X'; }).sort((a, b) => { return a.ts - b.ts; });

if (!main.length) {
   console.log('no renderer main thread events');
   process.exit(0);
}

const t0 = main[0].ts,
      tEnd = main[main.length - 1].ts,
      ms = (us) => { return Math.round(us / 100) / 10; };

const INTERESTING = new Set([
   'RunTask', 'UpdateLayoutTree', 'Layout', 'PrePaint', 'Paint', 'Layerize', 'Commit', 'FunctionCall', 'EventDispatch',
   'TimerFire', 'FireAnimationFrame', 'ParseHTML', 'RunMicrotasks', 'MinorGC', 'MajorGC', 'HitTest', 'EvaluateScript',
   'v8.compile', 'IntersectionObserverController::computeIntersections', 'ResizeObserverController::deliverObservations',
   'ScheduleStyleRecalculation', 'InvalidateLayout', 'UpdateLayerTree', 'CompositeLayers', 'ScrollLayer', 'XHRReadyStateChange',
   'FireIdleCallback', 'V8.GC_MC_BACKGROUND_MARKING', 'Animation', 'LocalFrameView::RunPostLifecycleSteps',
]);

const totals = new Map();

main.forEach((e) => {
   if (!INTERESTING.has(e.name)) {
      return;
   }
   const t = totals.get(e.name) || { n: 0, dur: 0, max: 0 };

   t.n += 1;
   t.dur += e.dur || 0;
   t.max = Math.max(t.max, e.dur || 0);
   totals.set(e.name, t);
});

console.log(`trace ${file}: ${ms(tEnd - t0)} ms of main thread timeline`);
console.log('\nname                          count   total ms   max ms');
[ ...totals.entries() ].sort((a, b) => { return b[1].dur - a[1].dur; }).forEach(([ name, t ]) => {
   console.log(`${name.slice(0, 29).padEnd(29)} ${String(t.n).padStart(6)} ${String(ms(t.dur)).padStart(10)} ${String(ms(t.max)).padStart(8)}`);
});

// Long tasks with the heaviest descendants by name.
const tasks = main.filter((e) => { return e.name === 'RunTask' && e.dur >= 50000; });

console.log(`\nlong tasks (>= 50 ms): ${tasks.length}, total ${ms(tasks.reduce((m, e) => { return m + e.dur; }, 0))} ms`);
tasks.sort((a, b) => { return b.dur - a.dur; }).slice(0, 12).forEach((task) => {
   const inside = new Map();

   main.forEach((e) => {
      if (e !== task && e.ts >= task.ts && e.ts + (e.dur || 0) <= task.ts + task.dur && INTERESTING.has(e.name)) {
         inside.set(e.name, (inside.get(e.name) || 0) + (e.dur || 0));
      }
   });
   const parts = [ ...inside.entries() ].sort((a, b) => { return b[1] - a[1]; }).slice(0, 6)
      .map(([ n, d ]) => { return `${n}=${ms(d)}`; }).join(' ');

   console.log(`  @${ms(task.ts - t0)} ms  dur ${ms(task.dur)} ms  ${parts}`);
});

// Layout details: dirty object counts.
const layouts = main.filter((e) => { return e.name === 'Layout' && e.dur > 2000; });

if (layouts.length) {
   console.log('\nlayouts over 2 ms (dur, dirtyObjects/totalObjects, partial):');
   layouts.sort((a, b) => { return b.dur - a.dur; }).slice(0, 10).forEach((e) => {
      const b = e.args?.beginData || {};

      console.log(`  @${ms(e.ts - t0)} ${ms(e.dur)} ms  ${b.dirtyObjects}/${b.totalObjects} partial=${b.partialLayout}`);
   });
}
const styles = main.filter((e) => { return e.name === 'UpdateLayoutTree' && e.dur > 2000; });

if (styles.length) {
   console.log('\nstyle recalcs over 2 ms (dur, elementCount):');
   styles.sort((a, b) => { return b.dur - a.dur; }).slice(0, 10).forEach((e) => {
      console.log(`  @${ms(e.ts - t0)} ${ms(e.dur)} ms  elements=${e.args?.elementCount}`);
   });
}

// Frames: use DrawFrame / BeginFrame presentation from any thread.
const presented = events.filter((e) => { return e.name === 'PipelineReporter' && e.ph === 'b'; }),
      dropped = presented.filter((e) => { return e.args?.frame_reporter?.state === 'STATE_DROPPED'; });

if (presented.length) {
   const affectsSmoothness = presented.filter((e) => { return e.args?.frame_reporter?.affects_smoothness; }),
         droppedSmooth = affectsSmoothness.filter((e) => { return e.args?.frame_reporter?.state === 'STATE_DROPPED'; });

   console.log(`\nframes: ${presented.length} reported, ${dropped.length} dropped; affecting smoothness ${affectsSmoothness.length}, dropped ${droppedSmooth.length}`);
}

// CPU profile self time.
const nodes = new Map(),
      self = new Map();

let totalSamples = 0;

events.forEach((e) => {
   if (e.name !== 'ProfileChunk' || `${e.pid}:${e.tid}`.split(':')[0] !== mainKey.split(':')[0]) {
      return;
   }
   const cp = e.args?.data?.cpuProfile,
         deltas = e.args?.data?.timeDeltas || [];

   (cp?.nodes || []).forEach((n) => { nodes.set(n.id, n); });
   (cp?.samples || []).forEach((id, i) => {
      self.set(id, (self.get(id) || 0) + (deltas[i] || 0));
      totalSamples += deltas[i] || 0;
   });
});

if (nodes.size) {
   const byFn = new Map();

   self.forEach((dur, id) => {
      const cf = nodes.get(id)?.callFrame;

      if (!cf) {
         return;
      }
      const url = (cf.url || '').replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '').replace(/.*node_modules\//, 'nm/'),
            key = `${cf.functionName || '(anonymous)'} ${url}:${cf.lineNumber ?? ''}`;

      byFn.set(key, (byFn.get(key) || 0) + dur);
   });
   console.log(`\ntop JS self time (profile total ${ms(totalSamples)} ms):`);
   [ ...byFn.entries() ].sort((a, b) => { return b[1] - a[1]; }).slice(0, topN).forEach(([ key, dur ]) => {
      console.log(`  ${String(ms(dur)).padStart(8)} ms  ${key.slice(0, 150)}`);
   });
}
