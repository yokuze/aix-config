---
paths:
  - "**/*.css"
  - "**/*.scss"
  - "**/*.vue"
---

* Always use SCSS, not CSS
* If using a component library, prefer its components, props, built-in options, and
  utility classes over custom styling
* Consider adding a custom utility class to the global SCSS if a pattern is used in
  multiple places (e.g. text truncation, screen reader text, grid patterns)
* Use CSS logical properties: `margin-inline-start`, not `margin-left`;
  `text-align: start`, not `text-align: left`
* Use CSS variables for theme-able values
* If the build config auto-injects SCSS namespaces (e.g. Vite's
  `css.preprocessorOptions` in `vite.config.ts`), use their mixins, variables, and
  functions over hard-coded values
* DO NOT use `@extend`
* DO NOT override `line-height` to values other than `1` unless you have a very good
  reason

## Theming

Name theme variables with this pattern. Include the namespace prefix (e.g. `app-`) only
if the project uses one:

```text
--<namespace>-<component>-<property>
--<namespace>-<component>-<subComponentOrVariant>-<property>--<state>
```

Examples: `--button-fill-color`, `--button-fill-bgColor--hover`,
`--chip-borderColor--selected`, `--app-toggle-bgColor--active`

For light/dark mode with explicit theme classes, define the variables in three places:

   1. `:root, .theme--light { ... }`: light mode (default and explicit opt-in)
   2. `.theme--dark { ... }`: dark mode (explicit opt-in)
   3. `@media (prefers-color-scheme: dark) { :root:not(.theme--light) { ... } }`:
      system-preference dark mode

## Class names (BEM-like)

* **Block**: the component root class, the component name in camelCase (e.g. `.card`,
  `.progressBar`). Projects may use a namespace prefix (e.g. `.app-card`)
* **Element**: hyphen-separated from the block (e.g. `.card-body`, `.button-label`)
* **Modifier**: double-hyphen suffix (e.g. `.button--disabled`,
  `.card--layout-horizontal`)

Compose them with SCSS `&` nesting:

```scss
.card {
   &-body {
      &-primaryArea { /* .card-body-primaryArea */ }
   }
   &--disabled { /* .card--disabled */ }
}
```

When consumers fill a component's slots with custom content, export a frozen object of
the class names they need and pass them to the slots with `v-bind`. Export only the class
names required for styling slotted content or test assertions:

```ts
export const cardCSSClasses = Object.freeze({
   cardPrimaryArea: 'card-body-primaryArea',
   cardTitle: 'card-title',
});
```

## Property order

   1. Positioning: `position`, `z-index`, `top`, `inset-inline-end`
   2. Display and box model: `display`, `overflow`, `width`, `padding`, `border`, `margin`
   3. Color: `background`, `color`
   4. Text: `font-family`, `font-size`, `line-height`, `text-align`
   5. Everything else, e.g. `cursor`

## Vue scoped styles

* Use `:deep()` to style slotted or child-component content from a scoped block, e.g.
  `:deep(.card-title)`, `:deep(> .icon)`
* Use `v-bind()` to read a reactive value from `<script setup>`, e.g.
  `aspect-ratio: v-bind(aspectRatio);`

## Responsive design

* No fixed pixel breakpoints. Use Flexbox, CSS Grid, and container-relative sizing
* Put hover styles that should not show on touch-only devices in `@media (hover: hover)`
  or a project-provided hover mixin
* Use `prefers-reduced-motion: reduce` to disable animations where appropriate
* Consider whether a component's text should be user-selectable. Use `user-select: none`
  for button-like interactive elements

## SCSS syntax

* Use `@use` and `@forward`, not `@import`. Load built-in modules with
  `@use 'sass:map' as map;`
* Prefer the modern Dart Sass compiler API (`api: 'modern-compiler'` in Vite config)
* Use CSS Modules (`.module.scss`) only for demo/story styling, not in library components.
  Use `:global()` within a module file to target third-party data attributes
