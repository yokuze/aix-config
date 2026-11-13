// Records each Tauri IPC call of a webview where Tauri sends commands with
// `window.ipc.postMessage` and not with `fetch`: Android always, and another platform
// after a custom protocol request failed. Evaluate this file in the page, or pass it to
// the Chrome DevTools Protocol method `Page.addScriptToEvaluateOnNewDocument` to include
// boot.
//
// Read the result from `window.__ipc.calls`: `{ cmd, args, start, end, size }` for each
// call, with times from `performance.now()` and `size` in characters of the response.
// `window.__ipc.clear()` empties the list before a scenario.
(() => {
   if (window.__ipc) { return 'already'; }
   const calls = [], byCallback = new Map();
   window.__ipc = { calls, clear() { calls.length = 0; } };
   // Tauri serializes `{ cmd, callback, error, payload }` with JSON.stringify and passes
   // it to a native bridge. `__TAURI_INTERNALS__.invoke` and `window.ipc.postMessage` are
   // not writable, so this records the message as JSON.stringify receives it.
   const stringify = JSON.stringify;
   JSON.stringify = function (value, ...rest) {
      if (value && typeof value === 'object' && typeof value.cmd === 'string' && 'callback' in value && 'error' in value) {
         let args = '';
         try { args = stringify(value.payload ?? null).slice(0, 400); } catch (e) { args = '(unserializable)'; }
         const call = { cmd: value.cmd, args, start: performance.now() };
         calls.push(call); byCallback.set(value.callback, call); byCallback.set(value.error, call);
      }
      return stringify.call(this, value, ...rest);
   };
   const install = () => {
      const internals = window.__TAURI_INTERNALS__;
      if (!internals || !internals.callbacks) { return false; }
      const callbacks = internals.callbacks, get = callbacks.get.bind(callbacks);
      callbacks.get = (id) => {
         const fn = get(id), call = byCallback.get(id);
         if (!call || !fn) { return fn; }
         return (data) => {
            if (call.end === undefined) {
               call.end = performance.now();
               try { call.size = typeof data === 'string' ? data.length : data instanceof ArrayBuffer ? data.byteLength : stringify(data ?? null).length; } catch (e) { call.size = -1; }
            }
            return fn(data);
         };
      };
      return true;
   };
   if (!install()) { const timer = setInterval(() => { if (install()) { clearInterval(timer); } }, 1); }
   return 'installed';
})()
