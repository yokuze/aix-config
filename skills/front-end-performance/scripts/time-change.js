// Defines `window.__timeChange(apply, revert, runs)`. It times how long the browser
// takes to restyle and lay out the page after one change. Evaluate this file in the
// page once, then call the function from a second script:
//
//    await __timeChange(
//       () => { document.documentElement.classList.add('x-test'); },
//       () => { document.documentElement.classList.remove('x-test'); },
//    )
//
// Each run applies the change and reads `document.body.offsetHeight`, which makes the
// browser finish style and layout before the clock stops. The result is in ms. Report
// the median. WebKit gives `performance.now()` a 1 ms resolution, so use 10 runs there.
(() => {
   const DEFAULT_RUNS = 7;

   const nextFrame = () => {
      return new Promise((resolve) => { requestAnimationFrame(() => { setTimeout(resolve, 0); }); });
   };

   const flush = () => { return document.body.offsetHeight; };

   const timeOnce = (change) => {
      const start = performance.now();

      change();
      flush();

      return performance.now() - start;
   };

   const median = (values) => {
      const sorted = [ ...values ].sort((a, b) => { return a - b; });

      return Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10;
   };

   window.__timeChange = async (apply, revert, runs = DEFAULT_RUNS) => {
      const applyTimes = [],
            revertTimes = [];

      flush();

      for (let run = 0; run < runs; run += 1) {
         await nextFrame();
         applyTimes.push(timeOnce(apply));
         await nextFrame();
         revertTimes.push(timeOnce(revert));
      }

      return {
         elements: document.getElementsByTagName('*').length,
         applyMs: median(applyTimes),
         revertMs: median(revertTimes),
         runs,
      };
   };

   return 'defined __timeChange';
})()
