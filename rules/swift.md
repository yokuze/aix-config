---
paths:
  - "**/*.swift"
  - "**/Package.swift"
---

These standards supplement the Silvermine coding standards. Where Swift community
conventions conflict with the general standard, the Swift-specific rule takes precedence.

## Naming and formatting

* Follow Swift API Design Guidelines for naming
* camelCase for all variables, functions, properties, and constants, including static
  members. Do not use `snake_case` for static functions, `UPPER_SNAKE_CASE` for
  constants, or underscore prefixes for private members
* Omit `get` and `list` prefixes for accessor methods (good: `user(id:)`,
  `activeUsers()`, bad: `getUser(id:)`, `listUsers()`)
* Indent continuation lines by 3 spaces

## Code organization

* Use the most restrictive access control possible; default to `private`
* One type per file unless types are closely related
* Ordering: properties, initializers, computed properties, public methods, private
  methods
* Use extensions to organize code by functionality (one protocol per extension)

## Swift features

* **Never** force unwrap (`!`) except in tests or when truly impossible to be nil
* Prefer structs over classes unless you need identity semantics or inheritance
* Use Swift Concurrency (`async`/`await`, `async let`, actors) over callback patterns
* Use Swift 6 strict concurrency checking and `@Sendable` annotations
* Prefer named parameters over shorthand (`$0`, `$1`) for closures longer than a single
  expression
* Be explicit about capture lists in closures, e.g. `[weak self]`
* Use `///` documentation comments with `- Parameters:` and `- Returns:` markup, not JSDoc

## Testing

* Prefer Swift Testing framework (`@Test`, `#expect`) over XCTest for new tests
* Test all public interfaces

## Dependencies (Swift Package Manager)

* Always specify exact versions: `.package(url: "...", exact: "1.4.2")`. No `from:`,
  version ranges, or branch dependencies
