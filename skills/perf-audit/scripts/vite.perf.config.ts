/* eslint-disable no-process-env */
// The project's Vite config plus a <script> tag that loads collector.js from record.mjs
// before any app code runs, so a run includes app boot. See README.md.
import { mergeConfig, type Plugin } from 'vite';
import base from '../vite.config';

const SINK = process.env.PERF_SINK || 'http://127.0.0.1:47600';

const injectCollector: Plugin = {
   name: 'perf-collector',
   apply: 'serve',
   transformIndexHtml: {
      order: 'pre',
      // Only the root page. A second HTML entry, for example a second Tauri window, would
      // mix its frames with the root page's frames.
      handler(html, ctx) {
         if (!ctx.path.endsWith('/index.html') && ctx.path !== '/') {
            return html;
         }
         return {
            html,
            tags: [
               { tag: 'script', children: `window.__PERF_SINK__ = ${JSON.stringify(SINK)};`, injectTo: 'head-prepend' },
               { tag: 'script', attrs: { src: `${SINK}/collector.js` }, injectTo: 'head-prepend' },
            ],
         };
      },
   },
};

export default mergeConfig(base, { plugins: [ injectCollector ] });
