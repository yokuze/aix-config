# WKWebView (iOS and macOS)

## Slow in WebKit, not in Chromium

* A custom property write on `<html>` when `:root` has many custom properties. The same
  write on an element below `<html>` is far cheaper.
* A width change on a size query container restyles every descendant.
* A rule that matches every `::before` and `::after` triples the style work.

A class change on an ancestor, the common slow case in Chromium, is fast here.

A Tauri app often writes safe-area insets, a keyboard height, or a toolbar height as
custom properties. Write them on the element that reads them or on the app root, not on
`<html>`, and reset them to `initial` on the root of a large subtree.

Other differences:

* `content-visibility: auto` may show no gain.
* Check `CSS.supports('overflow-anchor', 'auto')` before you rely on scroll anchoring.
* `performance.now()` has a 1 ms resolution. Use more runs and the mean.

## Measure without a device build

An iOS debug build is slow and large. Mobile Safari in the simulator runs the same
engine. Save the app's rendered HTML and CSS from any running copy, serve it as a page
with a test script, and open it in the simulator. The steps are in the measuring
reference of `front-end-performance`. The times are for the Mac's CPU, so use them to
compare two versions.

## A window in the background

A WKWebView in a window that is hidden, covered, or not focused throttles the page.

* `requestAnimationFrame` callbacks stop, so a script that waits for a frame times out.
* Timers are clamped, so a timer-based measurement reports the clamp.
* A view transition can stay unfinished, with the new view off screen. Check the
  target's `getBoundingClientRect()` before you send a gesture.
* Microtasks are not throttled. Time framework work with a microtask drain loop.

Check `document.hasFocus()` first. Ask the user to bring the window to the front when a
measurement needs frames.

## The Tauri MCP bridge

* A script evaluation has a short timeout. A script that blocks longer fails, which
  shows that the main thread was blocked. To get the number, store results on `window`
  and read them in a second call.
* The macOS web view has no `Touch` constructor. Test touch behavior on a device or a
  simulator.
* A click sent through the bridge needs a focused window.
* With the single-instance plugin only one copy of the app runs on a machine. Check for
  a copy from another worktree before you start one.

## Real iPhone

Simulator results rank causes. They are not phone times. Say "not measured on an iPhone"
when no device run was done.
