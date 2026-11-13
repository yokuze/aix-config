// Reports the long animation frames of the page so far, including frames from before
// this script ran (`buffered: true`). Evaluate it in the page, for example with
// `node cdp.mjs run long-frames.js`. It needs Chromium 123 or later.
//
// For each of the 8 longest frames: `at` and `dur` in ms, `script` time, `styleLayout`
// time at the end of the frame, and for each script its `invoker`, its duration, and
// `forced`, the style and layout time that the script forced with a layout read.
(async () => {
   const COLLECT_MS = 300,
         TOP_FRAMES = 8,
         TOP_SCRIPTS = 4;

   const entries = await new Promise((resolve) => {
      const seen = [],
            observer = new PerformanceObserver((list) => { seen.push(...list.getEntries()); });

      observer.observe({ type: 'long-animation-frame', buffered: true });
      setTimeout(() => {
         observer.disconnect();
         resolve(seen);
      }, COLLECT_MS);
   });

   const sum = (items, read) => { return Math.round(items.reduce((memo, item) => { return memo + read(item); }, 0)); };

   const frames = entries.map((entry) => {
      return {
         at: Math.round(entry.startTime),
         dur: Math.round(entry.duration),
         script: sum(entry.scripts, (script) => { return script.duration; }),
         styleLayout: Math.round(entry.styleAndLayoutStart ? entry.startTime + entry.duration - entry.styleAndLayoutStart : 0),
         scripts: [ ...entry.scripts ]
            .sort((a, b) => { return b.duration - a.duration; })
            .slice(0, TOP_SCRIPTS)
            .map((script) => {
               return {
                  invoker: script.invoker,
                  fn: script.sourceFunctionName,
                  dur: Math.round(script.duration),
                  forced: Math.round(script.forcedStyleAndLayoutDuration),
               };
            }),
      };
   });

   return {
      now: Math.round(performance.now()),
      elements: document.getElementsByTagName('*').length,
      frames: frames.length,
      totalMs: sum(frames, (frame) => { return frame.dur; }),
      scriptMs: sum(frames, (frame) => { return frame.script; }),
      styleLayoutMs: sum(frames, (frame) => { return frame.styleLayout; }),
      longest: frames.sort((a, b) => { return b.dur - a.dur; }).slice(0, TOP_FRAMES),
   };
})()
