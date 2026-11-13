---
name: tauri-performance
description: Measure and fix performance in a Tauri v2 app on a real device (Android WebView, iOS and macOS WKWebView). Covers connecting to the WebView on a phone, recording IPC calls where the network panel shows none, command and plugin call cost, Android Content Capture and accessibility, and the traps of each platform's web view. Use with front-end-performance when a Tauri app is slow to start, slow to open a view, or slow on a phone and fast on the desktop.
---

# Tauri performance

Load `front-end-performance` first. Its method, references, and scripts apply to a Tauri
app unchanged. This skill adds what is specific to Tauri.

## What is different

* **Three engines.** Android and Windows run Chromium. iOS and macOS run WKWebView, and
  Linux runs WebKitGTK. A slow case in one engine can be fast in the other. Measure the
  platform that is slow.
* **The WebView version is the device's.** Read it from `navigator.userAgent` and state
  it with each number.
* **IPC is not a network request on Android.** See [IPC](references/ipc.md).
* **Each IPC call has a fixed cost on a phone.** The count of calls before a view
  renders matters, and calls in sequence add up.
* **Native code around the web view can cost more than the page.** See
  [Android WebView](references/android-webview.md).
* **The dev app is not the release app.** It loads the page from the dev server and may
  run a debug Rust profile. Serve a production front-end build to it, and read
  `[profile.dev]` in `Cargo.toml` before you report a command time.

## Method on a device

1. Check that the device is unlocked and the app is in front. A locked phone pauses the
   web view. Ask the user to unlock it, and do not change device settings without asking.
2. Serve a production build of the front end to the installed dev app.
3. Open the scenario with a deep link or a real tap, with no debugger attached. Then
   connect and run `long-frames.js`.
4. Record the IPC calls of the same scenario.
5. Split the time: script, style and layout, IPC wait, and time outside the page. Then
   choose what to fix.
6. For WebKit, see [WKWebView](references/wkwebview.md).

## Commands and the IPC layer

* Return only what the screen shows. Filter in SQL, not in Rust after the rows are
  loaded, and not in JavaScript after the response.
* Do not call a command once for each item of a list. Take the list as an argument.
* Do not make the same call with the same arguments twice in one screen change. Share it
  in the front end's data layer.
* Keep one handle for each plugin resource. Each `load` is an IPC call.
* Start the reads that depend only on the route at the same time.
* Read data again when it changes, not when a view becomes active.
* Time a command on the device from the front end, not its query on a desktop.

## Scripts

* `scripts/android-webview.sh <package> [port] [deep link]`: checks the lock state,
  restarts the app, and forwards the WebView's DevTools socket. `RESTART=0` attaches to
  the running app.
* `scripts/ipc-hook.js`: records each IPC call on Android with its command, arguments,
  duration, and response size.
* `scripts/compare-shots.py <a.raw> <b.raw> <top row> <bottom row>`: compares two raw
  Android screenshots pixel by pixel.
