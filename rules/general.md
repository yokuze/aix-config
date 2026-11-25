## Core principles

* ABSOLUTELY DO NOT implement functionality that a library already provides (e.g.
  parsing, validation, formatting). Use a dependency from `package.json` or `Cargo.toml`,
  or do deep research (NPM, GitHub, Cargo, etc.) to find one. Write new code only as a
  last resort
* Follow the patterns of similar code and components in the codebase
* Separate formatting-only changes from functional changes
* Be critical and thorough. Prefer truth and direct feedback over politeness
* ALWAYS ask yourself: Can I make this a reusable function/component?
* Make each change as easy as possible for a developer to use, execute, import, and
  configure
* After _any_ change:
   * Search for the tests, documentation, and other files that must change with it
   * Delete anything that is now unused
   * Consider a refactor to an abstraction that makes the code more maintainable
* Check your work after you finish a task:
   * Did I address everything I was asked to?
   * Run `npm run standards` (or `tsc` / `eslint` / `commitlint` / `markdownlint` /
     `cargo lint-clippy && cargo lint-fmt` as appropriate)
   * Test any change to behavior. Run the tests, then run the app and test the change
     manually

## Naming conventions

* snake_case for static functions
* kebab-case for file and directory names (e.g. `my-function.ts`), except a file that
  exports a class: PascalCase (e.g. `User.ts`)
* Tests: `ClassTheyAreTesting.test.ts`
* Define constants instead of magic numbers
* Do not export a type alias that is used once inside its own file

## Formatting

* **3 spaces** (never tabs)
* One blank line between unrelated statements

## Control structures and variables

* Most common case in the first `if`
* Positive logic over negative, e.g. `if (isToday)` vs `if (!isFuture && !isPast)`
* Ternary operator only for simple conditions
* Declare variables in the lowest possible scope, at the top of that scope before
  statements
* Avoid modifying input parameters (except immediate sanitization)

## Comments

* No useless comments, e.g. do not add `/** Creates the foo */` to `createFoo()`. Add a
  comment only when the code's rationale is not obvious from naming or context, and the
  comment answers "why," NOT "what" or "how"
* Do not write a comment that references how the code changed from a previous version
* Do not comment on types, parameters, or usage that are clear from code or naming
* Use ASCII in comments, never unicode symbols
* No commented-out code
