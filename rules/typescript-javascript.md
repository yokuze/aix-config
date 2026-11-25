---
paths:
  - "**/*.ts"
  - "**/*.js"
  - "**/*.mjs"
  - "**/*.cjs"
  - "**/*.vue"
---

Follow these standards:

* https://github.com/silvermine/silvermine-info/raw/refs/heads/master/coding-standards/typescript.md
* https://raw.githubusercontent.com/silvermine/silvermine-info/refs/heads/master/coding-standards.md

## Style

* Group consecutive declarations in one statement. Do not write a separate `const` for
  each simple, related assignment:

```typescript
const a = 1,
      b = 2,
      c = 3;
```

* Use template literals when they improve readability
* Use `String()` for explicit string conversion
* Code must be 140 characters or less; comments must be 91 characters or less
* Always wrap comments to use the full line length

## ABSOLUTELY DO NOT

* ABSOLUTELY DO NOT use `any` in TypeScript code
* ABSOLUTELY DO NOT use `as` typecasts to fix type narrowing issues; use or implement
  proper type guard functions instead
* ABSOLUTELY DO NOT use `do-while` loops, `for-in` loops, nested ternary operators, or
  multiline template literals

## Naming conventions

* Use `memo` as the accumulator in reduce functions
* Acronyms: ALL_CAPS except when first letter of camelCase property
   * Good: `id`, `assetID`, `lank`, `contentLANK`, `getAWSRole`
   * Bad: `assetId`, `contentLank`, `getAwsRole`
* Function naming:
   * Return single value: `get` + column name
   * Return single record: `get` + table name
   * Return multiple rows: `list` + table name
   * No return: strong verb + noun
   * Boolean: start with "is" (e.g., `isPublished`)

## Functions and logic

* Use higher-order functions (map, filter, reduce) to simplify logic
* Arrow function parameters must have parentheses and explicit returns (good: `(a) => {
  return value; }`, bad: `a => a.value`)
* No arrow functions as class properties
* Use arrow functions for simple cases (<3 instructions), named functions otherwise
* Use default parameter values instead of null/undefined checks
* Use RO-RO (Receive Object, Return Object) for passing and returning multiple parameters
* Use rest parameters instead of `arguments`
* Point-free style: when a callback is a direct function reference, pass it
  directly (good: `rules.map(lankFromRule)`, bad: `rules.map((rule) => { return
  lankFromRule(rule); })`)

## Destructuring

* Use: basic object/array destructuring, array destructuring with rest, renaming
* Use with caution: array destructuring with ignores
* Avoid: object destructuring with rest, deep data destructuring (not readable)

## Types and data

* Explicit types for exported variables and explicit return types for functions
* Reuse existing type definitions (e.g., Zod-inferred types) rather than duplicating
* Avoid excessive use of primitive types; encapsulate data in composite types
* Prefer immutability: `const`, `readonly` for immutable properties, `as const` for
  literals that never change
* Parameter properties: private only
* Iterators and generators: use with caution
* Prefer `instanceof` for error checking

## Imports

* If a `process.env` value must be set before an import, place the assignment at the top
  of the file, before imports
* When `process.env` values come from CLI args: import arg parser first, parse args,
  assign `process.env`, then import everything else
