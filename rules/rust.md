---
paths:
  - "**/*.rs"
  - "**/Cargo.toml"
  - "**/rustfmt.toml"
---

Standard Rust version: **`1.89.0`**. Edition: **`2024`**.

## Code standards

Follow the default `clippy` and `rustfmt` standards, with these exceptions:

```toml
# rustfmt.toml
tab_spaces = 3
hard_tabs = false
newline_style = "Unix"
remove_nested_parens = false
use_field_init_shorthand = true
use_try_shorthand = true
```

* Define error types with the `thiserror` crate. A plain error enum is acceptable when
  there are only a few error types, or the errors do not need to be serializable. For
  Tauri projects, see Tauri's error handling suggestion
* Pin dependencies to exact semver versions. No caret, tilde, wildcard, or comparison
  requirements. For `git` dependencies, specify a tag or hash, not a branch
* Do not introduce new dependencies not used in other Silvermine projects without
  consulting the team
* Do not write documentation tests. **Always set code examples in doc blocks to
  `no_run`** to prevent `cargo test` from executing them

## Documentation

* Every library crate has well-structured documentation available via `cargo doc --open`.
  The home page of the generated docs explains the crate's purpose and usage
* Follow the Rust documentation guidelines:
   * https://doc.rust-lang.org/rust-by-example/meta/doc.html
   * https://doc.rust-lang.org/book/ch14-02-publishing-to-crates-io.html
* Do not inline README.md into crate docs if it contains developer-only instructions. Use
  module-level `//!` comments or a separate `DEVELOPERS.md` instead
* For applications: add doc blocks to commonly-used modules, structs, enums, and functions

## Project configuration checklist

* `rustfmt.toml` with the settings above
* `Cargo.toml` with `[package]` `name`, `description`, `version` (semver, start at
  `0.1.0`), the standard `edition`, and a `rust-version` that matches
  `rust-toolchain.toml`
* Up-to-date README with linting and fixing instructions
* `rust-toolchain.toml` in the root:

```toml
[toolchain]
channel = "1.89.0"
components = ["rustfmt", "clippy"]
```

* `.cargo/config.toml` with lint and fix aliases:

```toml
[alias]
lint-clippy = "clippy --all-targets --all-features -- -D warnings"
fix-clippy = "clippy --fix"
lint-fmt = "fmt -- --check"
fix-fmt = "fmt"
```

* For projects with JavaScript/TypeScript, `rust:lint` in `npm run standards`:

```json
{
   "scripts": {
      "rust:lint": "cargo lint-clippy && cargo lint-fmt",
      "rust:lint:fix": "cargo fix-clippy && cargo fix-fmt",
      "standards": "npm run rust:lint"
   }
}
```
