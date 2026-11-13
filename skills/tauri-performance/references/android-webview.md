# Android WebView

## Connect

A debug build has WebView debugging on. The DevTools socket has the app's process id in
its name, so forward it again after each app restart.

```sh
scripts/android-webview.sh com.example.app 9222
CDP_PORT=9222 node <front-end-performance>/scripts/cdp.mjs eval 'navigator.userAgent'
```

This path does not depend on code inside the app. Use it when the Tauri MCP bridge stops
answering.

## Serve a production build to the dev app

The installed dev app loads its page from the dev server URL. Point that port on the
device at a preview server on the host.

```sh
npm run build
npx vite preview --host 127.0.0.1 --port 5199
adb reverse tcp:5173 tcp:5199
adb shell am force-stop com.example.app
```

A front-end change then needs no native rebuild. For an A/B run, serve the base commit
from a second worktree on another port and move the `adb reverse`.

## Open a scenario with no debugger attached

```sh
adb shell am force-stop com.example.app
adb shell am start -a android.intent.action.VIEW -d 'https://example.com/path?id=1' com.example.app
```

Escape `&` in the URL as `\&`. Wait for the page to finish, forward the socket, then run
`long-frames.js`. Its buffer has the frames from the open.

## Input

`adb shell input tap X Y` and `adb shell input swipe X1 Y1 X2 Y2 MS` send real touches.
A swipe with equal start and end is a long press. Coordinates are device pixels: CSS
pixels times `devicePixelRatio`. Touch events sent over the DevTools Protocol may not
scroll the page.

## The lock screen

A locked or sleeping phone pauses the WebView. `Runtime.evaluate` then never returns,
with no error.

```sh
adb shell dumpsys power | grep mWakefulness=     # Awake, or Dozing
adb shell dumpsys trust | grep -c deviceLocked=1 # 0 when unlocked
adb shell dumpsys window | grep mCurrentFocus    # the app, or NotificationShade
```

* `input keyevent KEYCODE_WAKEUP` turns the screen on. It does not unlock a secure lock
  screen. Ask the user.
* When the device is unlocked and the focus is `NotificationShade`,
  `adb shell wm dismiss-keyguard` puts the app in front.
* Do not run `svc power stayon` or change another device setting without asking.

## Content Capture turns on the accessibility tree

With no accessibility service on, Android's Content Capture service can ask the WebView
for an accessibility node shortly after launch. Chromium then keeps its accessibility
tree on. Every DOM change updates that tree in the renderer and again on the app's UI
thread, and the cost grows with the size of the DOM.

Detect it:

* `adb logcat | grep "Accessibility tree"` shows "Accessibility tree update queue is too
  big" for a large DOM.
* `adb shell settings get secure accessibility_enabled` prints `0` while the tree is on.
* A trace with the `accessibility` category shows `SerializeLifecycleStage`. In a
  default trace the time is inside `Commit`.
* Long frames with little script, style, or layout time.

Fix it in the activity. An accessibility service such as TalkBack still gets the tree.
Test with TalkBack on after the change.

```kotlin
override fun onWebViewCreate(webView: WebView) {
   super.onWebViewCreate(webView)
   // Content Capture asks each view for an accessibility node, which starts Chromium's
   // accessibility tree for the page.
   webView.importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
}
```

`importantForContentCapture` needs API level 30.

## A slow UI thread

When the time is on the app's UI thread and not in the page, sample the Java methods:

```sh
adb shell am start -n com.example.app/.MainActivity \
   --start-profiler /data/local/tmp/app.trace --sampling 500
adb shell am profile stop com.example.app
adb pull /data/local/tmp/app.trace
```

## Exact screenshots

```sh
adb exec-out screencap > a.raw
python3 scripts/compare-shots.py a.raw b.raw 400 2000
```

A PNG that a tool scales or compresses again cannot prove two renderings equal.

## Builds

* `tauri android dev` stays alive after it installs the app. A second build then waits
  on a file lock. Stop the first process before the next build.
* "Webpage not available" or a custom protocol timeout clears after `am force-stop` and
  a new start.
* The DOM of one scenario can differ by data state. Count the elements before you
  compare two runs.
