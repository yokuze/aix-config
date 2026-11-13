# IPC

## Record the calls

| Platform | How a command leaves the page | How to record it |
| --- | --- | --- |
| macOS, iOS, Windows, Linux | `fetch` to the `ipc` custom protocol | Wrap `window.fetch`. The `perf-audit` collector does this |
| Android | `JSON.stringify` of `{ cmd, callback, error, payload }`, then a native bridge | `scripts/ipc-hook.js` |

The other platforms use the Android bridge after a custom protocol request fails, for
example when a Content Security Policy blocks it. Tauri logs "IPC custom protocol
failed" when that happens.

On Android, commands do not show in the Network panel, and `__TAURI_INTERNALS__.invoke`
and `window.ipc.postMessage` are not writable. `ipc-hook.js` wraps `JSON.stringify` to
see each message and `__TAURI_INTERNALS__.callbacks.get` to time each response.

```sh
CDP_PORT=9222 node cdp.mjs run scripts/ipc-hook.js
CDP_PORT=9222 node cdp.mjs eval '__ipc.clear()'
# run the scenario with a real tap, then
CDP_PORT=9222 node cdp.mjs eval 'JSON.stringify(__ipc.calls)'
```

To include startup, install the hook before the page loads:

```js
import { readFileSync } from 'node:fs';
import { connect } from './cdp.mjs';

const page = await connect();

await page.send('Page.enable');
await page.send('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync('ipc-hook.js', 'utf8') });
await page.send('Page.reload');
```

## Read the recording

Group the calls by `cmd` and by `cmd` plus `args`. Report the count, total time, and
total response size for each group, and which calls wait for which.

* Identical `cmd` and `args` more than once is a duplicate.
* A long call with a small response spends its time in Rust or the database.
* A large response costs serialization in Rust and parsing in the page. Check whether
  the screen uses all of it at that moment.
* Many small calls of one kind at startup, such as one `listen` for each event, are
  round trips before the first screen.

## Rust-side fixes

The front-end fixes are in the data reads reference of `front-end-performance`.

* **Load the part, not the whole.** A command that takes a key for one section must put
  the key in the SQL. Keep the whole read for the cases the narrow read does not cover,
  and add a Rust test that compares the narrow read with the filtered whole read.
* **A fast path with a check.** When a faster query depends on a property that the data
  does not promise, check the property in the result and run the old query when the
  check fails. Imported data can break a rule that local data follows.
* **Startup.** Do not read a large file through IPC before the first screen when that
  screen does not use it.
* **Large payloads.** Consider raw bytes with `tauri::ipc::Response` or a
  `tauri::ipc::Channel`. Check the Tauri documentation for the version in use.

## Traps

* A debug Rust build is slower than a release build. Compare runs of the same profile.
* The first call after a cold start includes opening the database. Report warm and cold
  runs separately.
* A second running instance of the app can own the database or the single-instance lock.
  Ask before you stop a process you did not start.
