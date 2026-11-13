---
name: perf-audit
description: Profile a website, web app, or Tauri app (frame rates, network requests, Tauri IPC calls and events, input latency, CPU, memory), find slow or repeated requests and other bad data-access patterns, write a numbered findings doc, group the fixes into tasks, create them in the project's tracker, and say which tasks can run in parallel. Use when the user asks to audit performance, lag, slow views, request counts, or IPC call counts.
---

# Performance audit

The process has 7 steps. Each step ends with output the user reviews before the next
step. Do not skip ahead to creating tasks.

## 1. Install the tooling

The tooling is not committed. Copy it into the project and exclude it from git:

```sh
mkdir -p .perf
cp -n ~/.claude/skills/perf-audit/scripts/* .perf/
grep -qx '/.perf/' "$(git rev-parse --git-path info/exclude)" \
   || echo '/.perf/' >> "$(git rev-parse --git-path info/exclude)"
```

`.perf/README.md` documents the commands, the report sections, the record types, and the
limits. Read it before the first run.

`~/.claude/skills/perf-audit/` is an installed copy of this skill. If you change a script
in `.perf/` during an audit, tell the user, so they can copy the change to the skill's
source.

Find out what kind of project it is:

   * **Tauri app**: `src-tauri/tauri.conf.json` exists. Read `identifier`, `productName`,
     and `build.beforeDevCommand` from it
   * **Vite website or web app**: `vite.config.*` exists
   * **Other website or web app**: anything else, including a deployed URL

## 2. Record

1. Turn off dev overlays that add work to each run, for example Vue devtools
   (`vite-plugin-vue-devtools`) or React Query devtools. Ask before you change a
   committed file.
2. Start the recorder with `run_in_background`. For a website:

   ```sh
   node .perf/record.mjs --label <scenario>
   ```

   For a Tauri app on macOS, add the process flags so the run includes CPU and memory:

   ```sh
   node .perf/record.mjs --label <scenario> --app '<executable name>' --cache-marker <identifier>
   ```

3. Load the collector. Pick the first option that applies.

   * **Tauri app with Vite.** Start the app with the perf Vite config, so the run
     includes boot. Keep the flags from the project's `beforeDevCommand`:

     ```sh
     npx tauri dev --config '{"build":{"beforeDevCommand":"npx vite --config .perf/vite.perf.config.ts --host"}}'
     ```

   * **Website with Vite.** Run `npx vite --config .perf/vite.perf.config.ts`, then open
     the page with the Playwright MCP.
   * **Any website.** Use the Playwright MCP `browser_run_code_unsafe` tool to add the
     collector before the page loads, then reload:

     ```js
     async (page) => {
        await page.context().grantPermissions([ 'local-network-access' ]);
        await page.addInitScript({ path: '<absolute path>/.perf/collector.js' });
        await page.reload();
     }
     ```

     Chrome 142 and later block requests from a public page to `127.0.0.1` until the
     user grants "local network access". Grant it as shown, or the run has 0 records.

   * **A page or app that is already running.** Inject the collector with the Playwright
     MCP `browser_evaluate` tool or the Tauri MCP `webview_execute_js` tool. The run
     does not include boot:

     ```js
     window.__PERF_OPTIONS__ = { ipcArgs: true };
     document.head.append(Object.assign(document.createElement('script'), { src: 'http://127.0.0.1:47600/collector.js' }));
     ```

   In a Tauri app, set `window.__PERF_OPTIONS__ = { ipcArgs: true }` before the
   collector loads. It records the first 300 characters of each IPC request body. The
   repeated-calls table needs it.

4. Drive the scenario. Ask the user which mode they want:

   * **You drive** with the Playwright MCP or the Tauri MCP. Call
     `__perf.mark('<step>')` before each step.
   * **The user drives.** Tell them to say "done" when finished. Do not touch the app
     while they drive.

5. Call `__perf.flush()`, then stop the recorder with `TaskStop` when the scenario is
   done.

Some apps allow only one instance per machine. If another copy of the app is running,
ask before you stop it. If a hook blocks `curl`, call the `/mark` endpoint with
`__perf.mark()` in the page instead.

## 3. Report

```sh
node .perf/report.mjs                          # newest run
node .perf/report.mjs <run> --from <mark> --to <mark> --top 50
node .perf/report.mjs <run> --source <id>
```

The report picks the page load (`source`) with the most records. A collector from an
earlier page load can still post to the recorder. Pass `--source` to choose a page load.

Look for these patterns. Write down the request URL or IPC command, the count, and the
times:

   * the same request or IPC command with identical arguments more than once in one
     screen change
   * views that update while hidden (a cached tab or route that sends requests while
     another one shows)
   * requests that run one after another when they could run in parallel or as one
     request (waterfalls)
   * single requests or IPC calls over 1 s, and errors such as timeouts
   * responses over 100 KB when the screen uses a small part of them
   * one event that starts many reads, for example a window focus or a "data changed"
     event
   * long frames, and the requests, IPC calls, and events in progress during them
   * input latency over 200 ms
   * animations that run far shorter or longer than their declared duration

Check the "Collector overhead" section. If the collector used more than 2% of the main
thread, say so with the results.

## 4. Confirm each cause

Do not report a cause from the trace alone. For each pattern:

   * Read the code that makes the calls. Give `file:line` for the caller and the request
     or command.
   * Time a slow database query alone against a real database, and read its query plan
     (`EXPLAIN QUERY PLAN` in SQLite, `EXPLAIN ANALYZE` in PostgreSQL). Measure the
     rewrite the same way, and check that it returns the same rows.
   * Time a slow server endpoint alone with `curl -w '%{time_total}'`, to separate
     server time from client time.
   * Mark a cause as "not attributed" when you cannot confirm it.

Known traps:

   * Vue's KeepAlive does not pause effects in a deactivated component. Only
     `EffectScope.pause()` does.
   * In Tauri, `__TAURI_INTERNALS__.invoke` is not writable. The collector wraps
     `window.fetch` for `ipc://localhost/<cmd>` instead.
   * Browsers pause `requestAnimationFrame` in a hidden window or tab. In WebKit, a
     reload while the window is hidden can take minutes to mount. Keep the window
     visible.
   * WebKit (Safari, Tauri on macOS and iOS) gives `performance.now()` a 1 ms resolution.

## 5. Write the findings doc

Ask the user where to write the doc. Do not commit it unless they ask. It has:

   * one numbered `##` heading per finding, with the evidence (counts, times, run path)
     and the `file:line` references
   * a "Refactor plan" section that groups the fixes into lettered patterns (A, B, ...)
     with numbered items (A1, A2, ...), phases, and how to measure each one
   * a clean run of `npx -y markdownlint-cli2 <file>` with the project's config

Every proposed fix follows the project's rules. Read `CLAUDE.md`, `AGENTS.md`,
`.claude/rules/`, and the contributing guide before you propose a fix, and list the
rules that apply in the plan.

## 6. Group into tasks

1. List candidate MRs: each one a coherent change, reviewable on its own.
2. Rank them by value (measured time or request count removed) against effort.
3. Merge them into as few tasks as possible. A task can ship as at most 2 stacked MRs.
4. Ask the user which items to defer. Record deferred items in the findings doc.

Each task body has: the finding and plan numbers, numbered work items with `file:line`
and measurements, the MR split ("one MR" or "at most 2 stacked MRs"), the project rules,
and the before-and-after measuring scenario.

## 7. Create the tasks and schedule them

Ask the user which tracker, project, and section or iteration to use. Create the tasks
with the tracker's skill or CLI when one is installed, for example `gh issue create` for
GitHub. Build large payloads in a file in the scratchpad.
Record each dependency in the tracker. If the tracker has no dependency field, add a
"Depends on" line to the task body.

Report each task's URL. Then answer which tasks to start now:

   * Start the task with the largest measured gain that has no dependencies.
   * Two tasks can run in parallel when neither depends on the other and they change no
     file in common. List the shared files for each pair that conflicts. Grep the task
     bodies' `file:line` references to find them.
   * If only one app instance can run per machine, say which tasks need the app most for
     QA, so they do not run at the same time.
