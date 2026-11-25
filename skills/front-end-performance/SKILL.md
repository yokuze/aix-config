---
name: front-end-performance
description: Find and fix the cause of a slow web page or web view (slow open, slow tap, dropped frames, work while idle) and prove that the fix changes no behavior. Covers style recalculation, layout thrashing, large DOMs, repeated data reads, and third-party code. Use when a page is slow, or before changing a class, attribute, or custom property on an element with thousands of descendants.
---

# Front-end performance

The `perf-audit` skill records a scenario and lists the slow or repeated calls. This
skill is for the next step: find the cause, choose the fix, and prove it. For a Tauri
app, also load `tauri-performance`.

## Method

Do not write a fix before step 3 gives one cause with a measurement.

1. Reproduce on the slowest device the product supports, with a production build. Count
   the elements: `document.getElementsByTagName('*').length`.
2. Split the time by kind: script, style, layout, paint, data reads, and time outside the
   page. Run `scripts/long-frames.js`, then record a trace.
3. Attribute the cost to one rule or one call. Time one change with
   `scripts/time-change.js`, delete the suspect rules through CSSOM, and time it again.
4. Fix it in the code that owns the cause.
5. Choose the fix that restyles the fewest elements or makes the fewest calls.
6. Prove that behavior is identical.
7. Measure again the same way. Report before and after.
8. Check the other engine. Chromium and WebKit have different slow cases.

## Where to look

| Symptom | Likely cause | Reference |
| --- | --- | --- |
| Each tap or class toggle costs the same large time | One change restyles a whole subtree | [style recalculation](references/style-recalculation.md) |
| A drag or scroll drops frames | A custom property or inline style written on each frame on an ancestor | [style recalculation](references/style-recalculation.md) |
| A script reads layout between DOM writes, or a trace shows "Forced reflow" | Layout thrashing | [layout thrashing](references/layout-thrashing.md) |
| Open time grows with page size | Work for each element | [large DOMs](references/large-dom.md) |
| The main thread works while nothing moves | A frame loop in a library, or a hidden view that still updates | "Third-party code" below |
| A view waits before it renders | Repeated reads, reads in sequence, or a read of more than the view shows | [data reads](references/data-reads.md) |

How to measure each one is in [measuring](references/measuring.md).

## Evidence

* State the device, browser version, build type, and element count with each number.
* Report the median of several runs, with a frame between runs.
* Do not report a time from jsdom, a dev server, or a hidden or unfocused window.
* Turn off dev overlays before a run.
* A fix that does not change the number is not the fix. Say so and look again.

## Third-party code

* Fix a dependency's cost in the dependency. When the same team owns a component library
  and the app, the library's CSS is a library change. Keep it out of the app's merge
  request.
* A build-time patch of a dependency is a temporary step. Make the build fail when the
  patch does not match exactly once, patch the dev and production builds, and add a test
  that the patch matches the installed version.
* To find work while idle, trace an idle page for a few seconds and count
  `FireAnimationFrame` events. Look for a `requestAnimationFrame` loop that never stops,
  a polling timer, and observers of a cached view that is hidden.
* Check which classes and attributes a library sets on `<html>` or `<body>` during a
  press, a drag, and a scroll. Each one is a page-wide style invalidation for the rules
  that test it.

## Prove no behavior change

* Read every caller and every input it can pass, not the one scenario you measured.
  Include the empty case and data that the test fixtures do not have.
* When a fast path depends on a property that the data does not promise, check the
  property at runtime and run the old path when the check fails.
* Add a test that runs the old and the new read on the same data and compares them.
* For CSS, assert computed style, not class names. Check that the test fails without the
  fix.
* For a change that must not move anything, compare `scrollHeight` and the `offsetTop`
  of every block before and after, and compare raw screenshots.
* Check reduced motion, high contrast, right-to-left, and every document that loads the
  stylesheet.
* List what you did not measure.

## Scripts

* `scripts/cdp.mjs`: a Chrome DevTools Protocol client with no dependencies. It evaluates
  a script in a page and records traces, on desktop Chrome or an Android WebView.
* `scripts/long-frames.js`: reports the long animation frames of the page so far.
* `scripts/time-change.js`: times the restyle and layout that one change causes.
* `scripts/trace-summary.mjs`: totals a trace by event and lists long tasks, style
  recalculations with element counts, dropped frames, and JavaScript self time.
