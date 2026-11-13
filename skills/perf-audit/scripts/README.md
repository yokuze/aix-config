# Performance profiling

Local tooling to find lag, slow views, and views with too many requests in a website, a
web app, or a Tauri app. It is not committed. `.git/info/exclude` lists `/.perf/`.

Gathering and display are separate:

   * `collector.js` runs in the page or webview. It writes raw records as numbers into
     typed arrays and transfers them to a Worker, which posts them to the recorder
   * `record.mjs` receives those records. With `--app`, it also samples CPU and memory of
     a Tauri app on macOS. It writes `runs/<time>-<label>/web.jsonl` and `proc.jsonl`
   * `report.mjs` reads one run and prints stats tables. Run it again with other options
     at any time

## Record a run

Start the recorder first. For a website or web app:

```sh
node .perf/record.mjs --label open-settings
```

For a Tauri app on macOS, also pass the end of the executable path and the bundle
identifier from `tauri.conf.json`, so the recorder can find the app and its WebKit
helper processes:

```sh
node .perf/record.mjs --label open-settings --app 'my-app|My App' --cache-marker com.example.myapp
```

Then load the collector. Pick one of these.

A Vite project with the perf config. The collector loads before the app code, so the run
includes boot:

```sh
npx vite --config .perf/vite.perf.config.ts
```

For a Tauri app, put that command in `beforeDevCommand`:

```sh
npx tauri dev --config '{"build":{"beforeDevCommand":"npx vite --config .perf/vite.perf.config.ts --host"}}'
```

Any page in Playwright, before the page loads. Use an absolute path, then reload:

```js
await page.context().grantPermissions([ 'local-network-access' ]);
await page.addInitScript({ path: '/path/to/project/.perf/collector.js' });
```

A page or app that is already running. Run this through Playwright `browser_evaluate`,
the Tauri MCP `webview_execute_js` tool, or the browser console:

```js
document.head.append(Object.assign(document.createElement('script'), { src: 'http://127.0.0.1:47600/collector.js' }));
```

Mark the steps of a scenario. Use either form:

```sh
curl 'http://127.0.0.1:47600/mark?label=open-settings'
```

```js
__perf.mark('open-settings');
```

Press Ctrl-C in the recorder to stop.

## Read a run

```sh
node .perf/report.mjs                                   # newest run
node .perf/report.mjs .perf/runs/<dir> --from open-settings --to settings-shown
node .perf/report.mjs --top 50 --source <id>
```

The report has these sections:

   * Frames: refresh interval, frame time avg/p90/worst, dropped and long frames
   * Longest frames, with the route and the IPC calls, events, and input in progress
   * Transitions, CSS animations, Web Animations, and scrolls, grouped by kind, name, and
     target element. Each row has fps avg/best/worst per instance, frame p90 and worst,
     and dropped frames
   * Tauri only. IPC commands: count, total, avg, best, p50, p90, worst, request and
     response size, and errors. `plugin:http-client|fetch` calls, from
     `@silvermine/tauri-plugin-http-client`, are grouped by method and URL
   * Tauri only. Tauri events and channel messages: the run time of the JS handlers
   * Network resources by initiator and origin, and URLs requested more than once. This
     includes `fetch` and `XMLHttpRequest` calls. WebKit reports no resource timing for
     custom URL schemes such as `asset://`, so those are not included
   * Input latency from Event Timing: the time from input to the next paint
   * Activity per view: IPC, http-client, resource, and event counts between route changes
     and marks
   * With `--app`: CPU and memory of the app process and its WebKit WebContent,
     Networking, and GPU processes. Always: the DOM element count
   * Collector overhead: the main-thread time the collector used, per area, as ms per
     second and as a share of the run. The longest-frames table shows the collector time
     inside each frame

## Limits

   * Keep the window and tab visible. Browsers pause `requestAnimationFrame` and throttle
     timers in a hidden window or tab. The report shows how long the window was hidden
   * Frame times are main-thread frames. A CSS transform or opacity animation runs on the
     compositor and can look smooth while the main thread drops frames
   * WebKit (Safari, and Tauri on macOS and iOS) gives `performance.now()` and rAF
     timestamps a 1 ms resolution. At 120 Hz, one frame reads as 8 or 9 ms. The report
     uses the mean of normal frames for the refresh interval
   * The collector's self-time is wall time. If the OS pauses the main thread during
     collector code, that time is charged to the collector. A hidden window on a loaded
     machine shows this
   * IPC time runs from the `ipc://` fetch to the JS callback. "avg until response" is the
     part before the response arrives (Rust and the queue). Rust-side network time is
     inside IPC time
   * Process sampling uses macOS `top` and only finds WKWebView helper processes. On
     macOS, the `MEM` value is the memory footprint that Activity Monitor shows. WebKit
     helper processes are found by the cache files that they open. For a website, use
     the browser's own task manager or performance panel for process memory
   * Chrome 142 and later ask for the "local network access" permission before a public
     page can send requests to `127.0.0.1`. Until it is granted, the collector's requests
     wait and the run records nothing. In Playwright, call
     `context.grantPermissions([ 'local-network-access' ])`
   * A page whose Content Security Policy blocks `http://127.0.0.1:47600` or `blob:`
     Workers cannot load or run the collector. Use the Vite config, or a browser context
     that bypasses CSP
   * A dev build is slower than a production build. Turn off dev overlays, such as Vue
     devtools, for profiling. Compare runs with the same setup

## How the collector limits its own cost

These web APIs were checked with feature detection in WKWebView:

| API | Available | Use |
| --- | --- | --- |
| `Worker` from a Blob URL | yes | Builds JSON and sends HTTP off the main thread |
| `postMessage(buffer, [buffer])` | yes | Moves a full `Float64Array` chunk to the Worker without a copy |
| `PerformanceObserver` types `event`, `first-input`, `resource`, `paint`, `largest-contentful-paint`, `navigation` | yes | The browser records these itself |
| `navigator.sendBeacon` | yes | Sends the last rows on `pagehide`, when the Worker stops |
| `requestIdleCallback` | no | WebKit has not released it. See [WebKit bug 285049](https://bugs.webkit.org/show_bug.cgi?id=285049) |
| `scheduler.postTask`, `scheduler.yield` | no | |
| `SharedArrayBuffer` | no | The page is not cross-origin isolated |
| Long Tasks, Long Animation Frames | no | The report finds long frames from rAF times |

The collector uses only the APIs marked "yes". It also runs in Chromium.

On the main thread, the collector:

   * writes each record as one row of 12 numbers into a reused `Float64Array` chunk
   * stores each string once and writes its ID into rows. It caches the route ID and the
     description of each element
   * reuses one wrapper per Tauri event handler, so a repeated event creates no objects
   * parses only the IPC bodies of `plugin:http-client|fetch` and `plugin:event|*`
   * sends a chunk when it is full, or every 2 s when no animation or scroll is running.
     It waits up to 10 s for animations and scrolls to end

A `postMessage` that copies data costs about the same as `JSON.stringify` on the main
thread. A transfer does not copy, so the main thread does no serialization.

## Raw record types

`web.jsonl` has one JSON record per line, with times in epoch ms. `source` identifies the
page load. Types: `meta`, `frames` (`times` array), `anim`, `ipc`, `event`, `callback`,
`resource`, `input`, `route`, `mark`, `visibility`, `dom`, `overhead` (`ms` per
area), `navigation`, `paint`, and `warning`. A `frames` record also has `collectorMS`, the
collector time before each frame. `proc.jsonl` has `procs` (the processes found) and
`proc` (one sample: `cpu` %, `memMB`, `threads`).
