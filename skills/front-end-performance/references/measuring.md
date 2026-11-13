# Measuring

## Connect

`scripts/cdp.mjs` connects to any Chromium page that has remote debugging on.

```sh
# Desktop Chrome
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
   --remote-debugging-port=9222 --user-data-dir=/tmp/perf-profile http://localhost:4173

# Android WebView or Chrome on a device
adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof <package>)
```

```sh
node scripts/cdp.mjs eval 'document.getElementsByTagName("*").length'
node scripts/cdp.mjs run scripts/long-frames.js
node scripts/cdp.mjs trace out.json scenario.js
```

Serve a production build. To compare with the base commit, build it in a second worktree
and serve it on another port.

## Long animation frames

`scripts/long-frames.js` reads the Long Animation Frames API with `buffered: true`, so it
reports frames from before it ran. Open the page with no debugger attached, wait, then
connect and read. An attached debugger changes the timing.

* `script` and `styleLayout` split each frame's time.
* `scripts[].forced` is style and layout time that a script forced with a layout read.
  `invoker` says which handler.
* A long frame with little script, style, or layout time spent it in paint, commit, the
  accessibility tree, or HTML parsing. Record a trace.

## Traces

`cdp.mjs trace` records the timeline and a CPU profile. Read it with
`scripts/trace-summary.mjs` or the DevTools Performance panel.

* `UpdateLayoutTree` has `elementCount`. A count near the page's element count means one
  change restyled the whole page.
* `PipelineReporter` events with `state: STATE_DROPPED` are dropped frames.
* `FireAnimationFrame` counts frame callbacks. An idle page with no animation has none.

Categories to add with the `extra` option of `trace()`:

| Category | What it adds |
| --- | --- |
| `disabled-by-default-devtools.timeline.invalidationTracking` | which change scheduled each style recalculation |
| `disabled-by-default-blink.debug` | `SelectorStats`: match attempts and time for each selector |
| `accessibility` | accessibility tree updates in the renderer |

The first script after the CPU profiler starts runs slower. `trace()` runs an empty
script first. `SelectorStats` can fail to finish on a very large page. Delete rules
through CSSOM there.

## Time one change

Evaluate `scripts/time-change.js` once, then call `__timeChange(apply, revert)`. It
applies one change, reads `document.body.offsetHeight` so the browser finishes style and
layout, and reports the median.

* Time a class change on `<html>`, on the page container, and on the list root. Equal
  times at every level mean a rule tests an ancestor.
* Time a write of each custom property that the app writes at runtime.
* Delete one rule group and time the change again:

```js
for (const sheet of document.styleSheets) {
   for (let i = sheet.cssRules.length - 1; i >= 0; i -= 1) {
      if (sheet.cssRules[i].selectorText?.includes('.suspect-prefix-')) {
         sheet.deleteRule(i);
      }
   }
}
```

A rule inside `@media` or `@layer` is in the `cssRules` of that rule. Walk those lists
too.

## Input

Send input through the operating system when timing depends on real input. On Android
use `adb shell input tap` and `adb shell input swipe`, with coordinates in device pixels
(CSS pixels times `devicePixelRatio`). Synthetic touch events over the DevTools Protocol
may not scroll a WebView.

## A hidden or unfocused window

A browser stops `requestAnimationFrame` in a hidden window and clamps timers. Check
`document.hasFocus()` first. Microtasks are not throttled, so to time work that a
framework does on a microtask, drain microtasks in place of waiting for a frame:

```js
const drain = async (count) => { for (let i = 0; i < count; i += 1) { await Promise.resolve(); } };
const start = performance.now();

store.applyTheChange();
await drain(4000);

const ms = performance.now() - start;
```

A locked phone pauses the page, and a script evaluation then never returns.

## WebKit

A Chromium trace says nothing about WebKit. To measure WebKit with no device build:

1. From the running page, save the text of every style rule, the `outerHTML` of the app
   root, and the classes and inline style of `<html>`.
2. Serve a page built from those files, with a test script that sends its result to the
   server with `fetch`.
3. Open it in the iOS simulator with `xcrun simctl openurl <udid> <url>`. Start Safari
   first on a fresh simulator.
4. WebKit gives `performance.now()` a 1 ms resolution. Use more runs and the mean.
5. For WebKit function names, find the simulator's WebContent process with `ps` and run
   `sample <pid> 5`.

The times are for the Mac's CPU. Use them to compare two versions.

## One module

To time one function against real markup, serve a small page that imports the real
module with the project's bundler, and time it in a real browser after a warm-up loop.
Keep the page in a folder that git ignores.
