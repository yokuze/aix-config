// Raw performance collector for a web page or a Tauri webview. Not committed. See README.md.
//
// In a Tauri webview it also records IPC calls, Tauri events, and channel messages. On a
// plain web page those parts do nothing.
//
// The main thread does as little as it can:
//
// * Each record is one fixed-width row of numbers in a Float64Array chunk. Strings are
//   interned once, and each row stores the string's ID.
// * A full chunk goes to a Worker with `postMessage(buffer, [buffer])`, which
//   transfers the buffer without a copy. The Worker builds the JSON, posts it to
//   record.mjs, and returns the buffer for reuse.
// * The collector times its own main-thread work. Each frame row stores the collector
//   time since the previous frame. An `overhead` row each second splits that time by
//   area.
//
// WebKit gives performance.now() and rAF timestamps a 1 ms resolution. One
// measurement of a short handler reads as 0 or 1 ms. If the clock is floored to a fixed
// grid, the sum over many calls is close to the real total. The self-time is wall time,
// so it also includes any time the OS takes the thread away during collector code.
//
// Times in rows are performance.now() values. The Worker adds performance.timeOrigin so
// the records line up with the process samples that `record.mjs` takes.
(function() {
   if (window.__perf) {
      return;
   }

   const T = Object.freeze({
      FRAME: 1,
      ANIM: 2,
      IPC: 3,
      EVENT: 4,
      CALLBACK: 5,
      INPUT: 6,
      RESOURCE: 7,
      ROUTE: 8,
      MARK: 9,
      VISIBILITY: 10,
      DOM: 11,
      OVERHEAD: 12,
      TIMING: 13,
   });

   const SINK = window.__PERF_SINK__ || 'http://127.0.0.1:47600',
         FLUSH_INTERVAL_MS = 2000,
         SECOND_MS = 1000,
         SCROLL_IDLE_MS = 300,
         EVENT_TIMING_THRESHOLD_MS = 16,
         MAX_DETAIL_LENGTH = 300,
         ROW = 12,
         CHUNK_ROWS = 4096,
         // Tells apart the pages that post to one sink, for example after a reload.
         SOURCE = Math.random().toString(36).slice(2, 8),
         // Areas of collector work. `overhead` rows report milliseconds per area.
         AREAS = Object.freeze([ 'frames', 'spans', 'ipc', 'events', 'timeline', 'routes', 'dom', 'flush' ]),
         A = Object.freeze(Object.fromEntries(AREAS.map((name, i) => { return [ name, i ]; }))),
         areaMS = new Float64Array(AREAS.length),
         origin = performance.timeOrigin,
         originalFetch = window.fetch.bind(window),
         openSpans = new Set(),
         stringIDs = new Map(),
         strings = [],
         freeBuffers = [];

   let chunk = new Float64Array(CHUNK_ROWS * ROW),
       rows = 0,
       sentStrings = 0,
       sinceFrameMS = 0,
       running = true,
       routeID = 0,
       worker = null;

   // Self-timing ------------------------------------------------------------------------
   // `enter()` returns the start time. `leave(area, start)` adds the elapsed time.
   function enter() {
      return performance.now();
   }

   function leave(area, start) {
      const ms = performance.now() - start;

      areaMS[area] += ms;
      sinceFrameMS += ms;
   }

   // Rows and strings ---------------------------------------------------------------
   function intern(value) {
      const text = String(value).slice(0, MAX_DETAIL_LENGTH);

      let id = stringIDs.get(text);

      if (id === undefined) {
         id = strings.length;
         strings.push(text);
         stringIDs.set(text, id);
      }
      return id;
   }

   // NaN marks an empty field. Up to 11 fields follow the type. Rest parameters would
   // allocate an array for every record.
   // eslint-disable-next-line max-params
   function row(type, a, b, c, d, e, f, g, h, i, j, k) {
      const at = rows * ROW;

      chunk[at] = type;
      chunk[at + 1] = a === undefined ? NaN : a;
      chunk[at + 2] = b === undefined ? NaN : b;
      chunk[at + 3] = c === undefined ? NaN : c;
      chunk[at + 4] = d === undefined ? NaN : d;
      chunk[at + 5] = e === undefined ? NaN : e;
      chunk[at + 6] = f === undefined ? NaN : f;
      chunk[at + 7] = g === undefined ? NaN : g;
      chunk[at + 8] = h === undefined ? NaN : h;
      chunk[at + 9] = i === undefined ? NaN : i;
      chunk[at + 10] = j === undefined ? NaN : j;
      chunk[at + 11] = k === undefined ? NaN : k;
      rows += 1;
      if (rows === CHUNK_ROWS) {
         sendChunk();
      }
   }

   // Decoding runs in the Worker. It also runs on the main thread in `pagehide`, when the
   // Worker can no longer send. Keep it free of references to the outer scope.
   function decodeRows({ data, rowCount, rowWidth, names, timeOrigin, source }) {
      const out = [],
            frameTimes = [],
            frameCollectorMS = [],
            num = (v) => { return Number.isNaN(v) ? undefined : v; },
            str = (v) => { return Number.isNaN(v) ? undefined : names[v]; },
            abs = (v) => { return Number.isNaN(v) ? undefined : timeOrigin + v; };

      for (let r = 0; r < rowCount; r += 1) {
         const x = data.subarray(r * rowWidth, (r + 1) * rowWidth),
               type = x[0];

         if (type === 1) {
            frameTimes.push(timeOrigin + x[1]);
            frameCollectorMS.push(x[2]);
         } else if (type === 2) {
            out.push({
               type: 'anim',
               kind: str(x[1]),
               name: str(x[2]),
               target: str(x[3]),
               start: abs(x[4]),
               end: abs(x[5]),
               canceled: x[6] === 1,
               detached: x[6] === 2,
            });
         } else if (type === 3) {
            out.push({
               type: 'ipc',
               cmd: str(x[1]),
               detail: str(x[2]),
               route: str(x[3]),
               start: abs(x[4]),
               responded: abs(x[5]),
               end: abs(x[6]),
               reqBytes: num(x[7]),
               resBytes: num(x[8]),
               ok: x[9] === 1,
               fetchError: x[9] === -1 ? true : undefined,
               error: str(x[10]),
            });
         } else if (type === 4) {
            out.push({ type: 'event', name: str(x[1]), start: abs(x[2]), end: abs(x[3]), route: str(x[4]) });
         } else if (type === 5) {
            out.push({ type: 'callback', name: str(x[1]), id: num(x[2]), start: abs(x[3]), end: abs(x[4]) });
         } else if (type === 6) {
            out.push({
               type: 'input',
               name: str(x[1]),
               start: abs(x[2]),
               end: abs(x[3]),
               inputDelay: num(x[4]),
               processing: num(x[5]),
               target: str(x[6]),
               route: str(x[7]),
            });
         } else if (type === 7) {
            out.push({
               type: 'resource',
               name: str(x[1]),
               initiator: str(x[2]),
               start: abs(x[3]),
               end: abs(x[4]),
               ttfb: num(x[5]),
               transferSize: num(x[6]),
               bodySize: num(x[7]),
               status: num(x[8]),
               route: str(x[9]),
            });
         } else if (type === 8) {
            out.push({ type: 'route', how: str(x[1]), path: str(x[2]), start: abs(x[3]) });
         } else if (type === 9) {
            out.push({ type: 'mark', label: str(x[1]), path: str(x[2]), start: abs(x[3]) });
         } else if (type === 10) {
            out.push({ type: 'visibility', state: str(x[1]), start: abs(x[2]) });
         } else if (type === 11) {
            out.push({ type: 'dom', start: abs(x[1]), nodes: num(x[2]), openSpans: num(x[3]) });
         } else if (type === 12) {
            const areas = names[x[2]].split(','),
                  ms = {};

            areas.forEach((area, i) => { ms[area] = x[3 + i]; });
            out.push({ type: 'overhead', start: abs(x[1]), ms });
         } else if (type === 13) {
            out.push({ type: str(x[1]), name: str(x[2]), start: abs(x[3]), duration: num(x[4]) });
         }
      }
      if (frameTimes.length) {
         out.push({ type: 'frames', times: frameTimes, collectorMS: frameCollectorMS });
      }
      return out.map((r) => { return JSON.stringify({ ...r, source }); }).join('\n');
   }

   function workerMain() {
      const names = [],
            unsent = [];

      let config = null,
          sending = false;

      async function send() {
         if (sending || !unsent.length) {
            return;
         }
         sending = true;
         const body = unsent.splice(0, unsent.length).join('\n');

         try {
            await fetch(`${config.sink}/ingest?source=${config.source}`, { method: 'POST', body });
         } catch(_e) {
            unsent.unshift(body);
         }
         sending = false;
      }

      self.onmessage = (e) => {
         const msg = e.data;

         if (msg.config) {
            config = msg.config;
            setInterval(send, config.retryMS);
            return;
         }
         names.push(...msg.strings);
         if (msg.records) {
            unsent.push(msg.records.map((r) => { return JSON.stringify({ ...r, source: config.source }); }).join('\n'));
         }
         if (msg.buffer) {
            // eslint-disable-next-line no-undef
            unsent.push(decodeRows({
               data: new Float64Array(msg.buffer),
               rowCount: msg.rows,
               rowWidth: msg.rowWidth,
               names,
               timeOrigin: config.timeOrigin,
               source: config.source,
            }));
            self.postMessage({ buffer: msg.buffer }, [ msg.buffer ]);
         }
         send();
      };
   }

   function startWorker() {
      const code = `${decodeRows.toString()}\n(${workerMain.toString()})();`,
            url = URL.createObjectURL(new Blob([ code ], { type: 'text/javascript' }));

      worker = new Worker(url);
      worker.onmessage = (e) => { freeBuffers.push(new Float64Array(e.data.buffer)); };
      worker.postMessage({ config: { sink: SINK, source: SOURCE, timeOrigin: origin, retryMS: FLUSH_INTERVAL_MS } });
   }

   function newStrings() {
      const list = strings.slice(sentStrings);

      sentStrings = strings.length;
      return list;
   }

   function sendChunk() {
      const start = enter(),
            buffer = chunk.buffer;

      worker.postMessage({ buffer, rows, rowWidth: ROW, strings: newStrings() }, [ buffer ]);
      chunk = freeBuffers.pop() || new Float64Array(CHUNK_ROWS * ROW);
      rows = 0;
      leave(A.flush, start);
   }

   // Rare records (meta, warnings) are plain objects. They do not use rows.
   function sendRecords(records) {
      worker.postMessage({ records, strings: newStrings() });
   }

   function describe(el) {
      if (!el || !el.tagName) {
         return el === document ? 'document' : String(el && el.nodeName);
      }

      const classes = Array.from(el.classList || [])
         .filter((c) => { return !c.startsWith('data-v-'); })
         .slice(0, 3)
         .map((c) => { return `.${c}`; })
         .join('');

      return el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + classes;
   }

   const targetIDs = new WeakMap();

   function targetID(el) {
      let id = el && typeof el === 'object' ? targetIDs.get(el) : undefined;

      if (id === undefined) {
         id = intern(describe(el));
         if (el && typeof el === 'object') {
            targetIDs.set(el, id);
         }
      }
      return id;
   }

   function currentLocation() {
      return window.location.pathname + window.location.search + window.location.hash;
   }

   // Frames ---------------------------------------------------------------------------
   // A rAF loop records the main-thread frame times. CSS transform/opacity animations
   // run on the compositor and can stay smooth while these frames are long.
   function onFrame(t) {
      if (!running) {
         return;
      }

      const start = enter();

      row(T.FRAME, t, sinceFrameMS);
      sinceFrameMS = 0;
      requestAnimationFrame(onFrame);
      leave(A.frames, start);
   }

   // Animations, transitions, and scrolls are spans -----------------------------------
   const KIND = Object.freeze({
      transition: intern('transition'),
      animation: intern('animation'),
      waapi: intern('waapi'),
      scroll: intern('scroll'),
   });

   const spansByElement = new WeakMap();

   function openSpan(kind, el, name) {
      let byName = spansByElement.get(el);

      if (!byName) {
         byName = new Map();
         spansByElement.set(el, byName);
      }
      if (!byName.has(name)) {
         const span = { kind, name, target: targetID(el), start: performance.now(), el };

         byName.set(name, span);
         openSpans.add(span);
      }
   }

   function finishSpan(span, end, flag) {
      openSpans.delete(span);
      row(T.ANIM, span.kind, intern(span.name), span.target, span.start, end, flag);
   }

   function closeSpan(el, name, canceled) {
      const byName = spansByElement.get(el),
            span = byName && byName.get(name);

      if (span) {
         byName.delete(name);
         finishSpan(span, performance.now(), canceled ? 1 : 0);
      }
   }

   function spanListener(kind, nameOf, closing, canceled) {
      return (e) => {
         const start = enter();

         if (closing) {
            closeSpan(e.target, nameOf(e), canceled);
         } else {
            openSpan(kind, e.target, nameOf(e));
         }
         leave(A.spans, start);
      };
   }

   const propertyName = (e) => { return e.propertyName; },
         animationName = (e) => { return e.animationName; };

   document.addEventListener('transitionrun', spanListener(KIND.transition, propertyName, false), true);
   document.addEventListener('transitionend', spanListener(KIND.transition, propertyName, true, false), true);
   document.addEventListener('transitioncancel', spanListener(KIND.transition, propertyName, true, true), true);
   document.addEventListener('animationstart', spanListener(KIND.animation, animationName, false), true);
   document.addEventListener('animationend', spanListener(KIND.animation, animationName, true, false), true);
   document.addEventListener('animationcancel', spanListener(KIND.animation, animationName, true, true), true);

   const originalAnimate = Element.prototype.animate;

   function isAnimatedProperty(p) {
      return p !== 'offset' && p !== 'easing' && p !== 'composite';
   }

   Element.prototype.animate = function(keyframes, options) {
      const animation = originalAnimate.call(this, keyframes, options),
            start = enter(),
            frames = Array.isArray(keyframes) ? keyframes : [ keyframes || {} ],
            keys = new Set(frames.flatMap(Object.keys)),
            name = `waapi:${Array.from(keys).filter(isAnimatedProperty).join(',')}`;

      openSpan(KIND.waapi, this, name);
      animation.finished.then(closeSpan.bind(null, this, name, false), closeSpan.bind(null, this, name, true));
      leave(A.spans, start);
      return animation;
   };

   const scrollTimers = new WeakMap();

   function endScroll(el) {
      const start = enter();

      clearTimeout(scrollTimers.get(el));
      scrollTimers.delete(el);
      closeSpan(el, 'scroll', false);
      leave(A.spans, start);
   }

   document.addEventListener('scroll', (e) => {
      const start = enter(),
            el = e.target;

      openSpan(KIND.scroll, el, 'scroll');
      clearTimeout(scrollTimers.get(el));
      scrollTimers.set(el, setTimeout(endScroll, SCROLL_IDLE_MS, el));
      leave(A.spans, start);
   }, true);
   document.addEventListener('scrollend', (e) => { endScroll(e.target); }, true);

   // An element removed mid-animation never fires an end event, so close its span here.
   function closeDetachedSpans() {
      openSpans.forEach((span) => {
         if (span.el !== document && span.el.isConnected === false) {
            spansByElement.get(span.el).delete(span.name);
            finishSpan(span, performance.now(), 2);
         }
      });
   }

   // IPC and events ------------------------------------------------------------------
   // Tauri defines `__TAURI_INTERNALS__.invoke` as read-only, so this wraps the two
   // things it calls: `fetch('ipc://localhost/<cmd>')` for the request, and
   // `callbacks.get(id)` for the response and for every event and channel message.
   const internals = window.__TAURI_INTERNALS__,
         pendingByCallback = new Map(),
         eventHandlers = new Map(),
         // Only these bodies are parsed, for the URL or the event name.
         PARSED_COMMANDS = new Set([ 'plugin:http-client|fetch', 'plugin:event|listen', 'plugin:event|emit' ]),
         CHANNEL = intern('channel'),
         RECORD_ARGS = !!(window.__PERF_OPTIONS__ && window.__PERF_OPTIONS__.ipcArgs),
         NO_DETAIL = undefined;

   function isIPCURL(url) {
      return url.startsWith('ipc://localhost/') || url.startsWith('http://ipc.localhost/');
   }

   function bodyBytes(body) {
      if (typeof body === 'string') {
         return body.length;
      }
      return body ? (body.byteLength || body.length || 0) : 0;
   }

   function parseDetail(cmd, body) {
      let json;

      try {
         json = JSON.parse(body);
      } catch(_e) {
         return NO_DETAIL;
      }
      if (cmd === 'plugin:event|listen') {
         eventHandlers.set(json.handler, intern(json.event));
      }
      if (cmd === 'plugin:http-client|fetch' && json.request) {
         return intern(`${json.request.method || 'GET'} ${json.request.url}`);
      }
      return json.event === undefined ? NO_DETAIL : intern(json.event);
   }

   // With `__PERF_OPTIONS__.ipcArgs`, the first 300 characters of each request body are
   // recorded, so the report can find repeated calls with the same arguments.
   function argsDetail(body) {
      return RECORD_ARGS && typeof body === 'string' && body !== '{}' ? intern(body) : NO_DETAIL;
   }

   function writeIPC(p) {
      row(T.IPC, p.cmd, p.detail, p.route, p.start, p.responded, p.end, p.reqBytes, p.resBytes, p.status, p.error);
   }

   function measureBody(p, res) {
      [ 'arrayBuffer', 'text', 'json' ].forEach((method) => {
         const original = res[method].bind(res);

         res[method] = async function() {
            const value = await (method === 'json' ? res.text() : original());

            p.resBytes = method === 'arrayBuffer' ? value.byteLength : value.length;
            return method === 'json' ? JSON.parse(value) : value;
         };
      });
   }

   function trackIPC(url, init) {
      const start = enter(),
            cmdText = decodeURIComponent(url.slice(url.indexOf('/', url.indexOf('//') + 2) + 1)),
            headers = new Headers(init && init.headers),
            body = init && init.body,
            detail = PARSED_COMMANDS.has(cmdText) && typeof body === 'string' ? parseDetail(cmdText, body) : argsDetail(body),
            p = { cmd: intern(cmdText), detail, route: routeID, start, reqBytes: bodyBytes(body) },
            callbackID = Number(headers.get('Tauri-Callback')),
            errorID = Number(headers.get('Tauri-Error'));

      pendingByCallback.set(callbackID, { p, ok: true, other: errorID });
      pendingByCallback.set(errorID, { p, ok: false, other: callbackID });
      leave(A.ipc, start);
      return p;
   }

   window.fetch = async function(input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);

      if (!isIPCURL(url)) {
         return originalFetch(input, init);
      }

      const p = trackIPC(url, init);

      try {
         const res = await originalFetch(input, init),
               start = enter();

         p.responded = start;
         measureBody(p, res);
         leave(A.ipc, start);
         return res;
      } catch(e) {
         p.responded = performance.now();
         p.status = -1;
         writeIPC(p);
         throw e;
      }
   };

   // One wrapper per callback function, so a repeated event allocates nothing.
   const wrappers = new WeakMap();

   function wrapResponse(id, pending, handler) {
      return function(data) {
         const start = enter(),
               p = pending.p;

         pendingByCallback.delete(id);
         pendingByCallback.delete(pending.other);
         p.status = pending.ok ? 1 : 0;
         if (!pending.ok) {
            p.error = intern(String(data && (data.message || data)));
         }
         leave(A.ipc, start);

         const result = handler(data),
               end = enter();

         p.end = end;
         writeIPC(p);
         leave(A.ipc, end);
         return result;
      };
   }

   function wrapListener(id, handler) {
      return function(data) {
         const start = performance.now(),
               result = handler(data),
               end = enter(),
               isEvent = data && typeof data.event === 'string' && 'payload' in data;

         if (isEvent) {
            row(T.EVENT, intern(data.event), start, end, routeID);
         } else {
            row(T.CALLBACK, eventHandlers.get(id) || CHANNEL, id, start, end);
         }
         leave(A.events, end);
         return result;
      };
   }

   if (internals && internals.callbacks && Object.isExtensible(internals.callbacks)) {
      const callbacks = internals.callbacks,
            originalGet = callbacks.get.bind(callbacks);

      callbacks.get = function(id) {
         const start = enter(),
               handler = originalGet(id),
               pending = pendingByCallback.get(id);

         let wrapped = handler;

         if (handler && pending) {
            wrapped = wrapResponse(id, pending, handler);
         } else if (handler) {
            wrapped = wrappers.get(handler);
            if (!wrapped) {
               wrapped = wrapListener(id, handler);
               wrappers.set(handler, wrapped);
            }
         }
         leave(A.events, start);
         return wrapped;
      };
   }

   // Routes --------------------------------------------------------------------------
   // The route ID is cached, so records do not build the location string.
   function recordRoute(how) {
      const start = enter(),
            path = intern(currentLocation());

      if (path !== routeID || how === 'pushState') {
         routeID = path;
         row(T.ROUTE, intern(how), path, start);
      }
      leave(A.routes, start);
   }

   [ 'pushState', 'replaceState' ].forEach((method) => {
      const original = history[method].bind(history);

      history[method] = function(...args) {
         const result = original(...args);

         recordRoute(method);
         return result;
      };
   });
   window.addEventListener('popstate', () => { recordRoute('popstate'); });
   window.addEventListener('hashchange', () => { recordRoute('hashchange'); });

   // Browsers pause requestAnimationFrame and throttle timers while the window is hidden,
   // so the report needs to know when that happened.
   function recordVisibility() {
      row(T.VISIBILITY, intern(document.visibilityState), performance.now());
   }

   document.addEventListener('visibilitychange', recordVisibility);

   // Performance timeline ------------------------------------------------------------
   // The browser records these entries itself. The observer callback gets them in batches.
   const RESOURCE_BUFFER_SIZE = 100000;

   performance.setResourceTimingBufferSize(RESOURCE_BUFFER_SIZE);

   function onResource(entry) {
      if (isIPCURL(entry.name) || entry.name.startsWith(SINK)) {
         return;
      }
      row(
         T.RESOURCE,
         intern(entry.name),
         intern(entry.initiatorType),
         entry.startTime,
         entry.responseEnd,
         entry.responseStart > 0 ? entry.responseStart - entry.requestStart : undefined,
         entry.transferSize,
         entry.decodedBodySize,
         entry.responseStatus,
         routeID
      );
   }

   function onTimelineEntry(entry) {
      if (entry.entryType === 'resource') {
         onResource(entry);
      } else if (entry.entryType === 'event' || entry.entryType === 'first-input') {
         row(
            T.INPUT,
            intern(entry.name),
            entry.startTime,
            entry.startTime + entry.duration,
            entry.processingStart - entry.startTime,
            entry.processingEnd - entry.processingStart,
            targetID(entry.target),
            routeID
         );
      } else {
         row(T.TIMING, intern(entry.entryType), intern(entry.name), entry.startTime, entry.duration);
      }
   }

   const observer = new PerformanceObserver((list) => {
      const start = enter();

      list.getEntries().forEach(onTimelineEntry);
      leave(A.timeline, start);
   });

   // Every second: DOM size and the collector's own time per area.
   const allElements = document.getElementsByTagName('*'),
         areaNames = intern(AREAS.join(','));

   function everySecond() {
      const start = enter();

      row(T.DOM, start, allElements.length, openSpans.size);
      leave(A.dom, start);
      row(T.OVERHEAD, performance.now(), areaNames, ...areaMS);
      areaMS.fill(0);
   }

   // Flush ---------------------------------------------------------------------------
   // A flush waits while an animation or scroll runs, unless the chunk is full.
   let lastFlush = performance.now();

   function flush(force) {
      const start = enter(),
            busy = openSpans.size > 0 && !force;

      closeDetachedSpans();
      leave(A.flush, start);
      if ((busy && performance.now() - lastFlush < FLUSH_INTERVAL_MS * 5) || !rows) {
         return;
      }
      lastFlush = performance.now();
      sendChunk();
   }

   // The Worker stops with the page, so the last rows go out with sendBeacon.
   window.addEventListener('pagehide', () => {
      navigator.sendBeacon(
         `${SINK}/ingest?source=${SOURCE}`,
         decodeRows({ data: chunk, rowCount: rows, rowWidth: ROW, names: strings, timeOrigin: origin, source: SOURCE })
      );
      rows = 0;
   });

   startWorker();
   sendRecords([
      {
         type: 'meta',
         start: origin + performance.now(),
         timeOrigin: origin,
         url: window.location.href,
         userAgent: navigator.userAgent,
         devicePixelRatio: window.devicePixelRatio,
         viewport: `${window.innerWidth}x${window.innerHeight}`,
         injectedDuringLoad: document.readyState === 'loading',
      },
      ...(!internals || (internals.callbacks && Object.isExtensible(internals.callbacks)) ? [] : [
         {
            type: 'warning',
            start: origin + performance.now(),
            message: 'Cannot wrap __TAURI_INTERNALS__.callbacks. IPC end times and events are missing.',
         },
      ]),
   ]);

   performance.getEntriesByType('resource').forEach(onResource);
   performance.getEntriesByType('navigation').forEach(onTimelineEntry);
   performance.getEntriesByType('paint').forEach(onTimelineEntry);
   observer.observe({ type: 'resource', buffered: false });
   [ 'event', 'first-input', 'paint', 'largest-contentful-paint' ].forEach((type) => {
      if (PerformanceObserver.supportedEntryTypes.includes(type)) {
         observer.observe({ type, buffered: true, durationThreshold: EVENT_TIMING_THRESHOLD_MS });
      }
   });

   const timers = [
      setInterval(flush, FLUSH_INTERVAL_MS),
      setInterval(everySecond, SECOND_MS),
   ];

   recordRoute('initial');
   recordVisibility();
   requestAnimationFrame(onFrame);

   window.__perf = {
      mark(label) {
         row(T.MARK, intern(label), intern(currentLocation()), performance.now());
      },
      flush() {
         flush(true);
      },
      stop() {
         running = false;
         timers.forEach(clearInterval);
         observer.disconnect();
         flush(true);
      },
   };
}());
