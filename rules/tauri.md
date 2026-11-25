---
paths:
  - "**/src-tauri/**/*.rs"
  - "**/src-tauri/**/*.kt"
  - "**/src-tauri/Cargo.toml"
  - "**/src-tauri/tauri.conf.json"
  - "**/src-tauri/tauri.conf.json5"
  - "**/src-tauri/tauri.conf.toml"
  - "**/tauri.conf.json"
  - "**/tauri.conf.json5"
  - "**/tauri.conf.toml"
---

* Assume Rust code must compile and run on Android, iOS, and Windows in addition to
  macOS/Linux. This applies to both Tauri projects and pure Rust crates.
* Account for platform differences, especially:
   * C library bindings (for example SQLite ABI, pointer sizes, and calling conventions)
   * Conditional compilation (`#[cfg(target_os = ...)]`) when platform-specific behavior
     is unavoidable
   * File path handling (use `std::path::Path`, not string manipulation)
   * Platform-specific dependencies and feature flags in `Cargo.toml`
* When introducing or modifying FFI/unsafe code, verify that types and assumptions are
  valid across all target platforms, especially 32-bit Android ARM versus 64-bit desktop.

## Performance

Load the `tauri-performance` skill before you measure or change the speed of a Tauri app.

* A command returns only what the screen shows. Filter in SQL, not in Rust after the
  rows are loaded, and not in JavaScript after the response.
* Do not add a command that the front end must call once for each item of a list.
* Time a command on a phone from the front end, not its query on a desktop.
* When a faster query depends on a property that the data does not promise, check the
  property in the result and run the earlier query when the check fails. Add a test that
  compares the two reads.
* Do not add a database index without asking.
* Each plugin `load` call is an IPC call. Keep one handle for each database or store.
* An IPC call is not a network request on Android. Record calls with the skill's
  `ipc-hook.js`.
* In the Android activity, set `importantForContentCapture` to
  `View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS` on the WebView. Content
  Capture can otherwise start Chromium's accessibility tree with no accessibility
  service on.
* Measure each engine. Android and Windows run Chromium. iOS, macOS, and Linux run
  WebKit.
