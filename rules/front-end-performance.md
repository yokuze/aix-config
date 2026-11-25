---
paths:
  - "**/*.css"
  - "**/*.scss"
  - "**/*.vue"
  - "**/*.tsx"
  - "**/*.jsx"
  - "**/*.svelte"
---

Load the `front-end-performance` skill before you investigate a slow page, and before you
change a class, attribute, or custom property on an element with thousands of
descendants.

## Selectors and state

* End each selector in a class. Do not end one in `*`, `> *`, `> :not(...)`, or a bare
  tag when an earlier part tests a class or attribute that changes at runtime. The
  browser then restyles every descendant of the element that has it.
* Do not use an attribute selector on `class`, such as `[class^='ui-'] *`.
* To mark the children of an element, put a class on each child from JavaScript. Do not
  use one class on the parent with a `> :not()` rule, or `:has()` on an ancestor of a
  large subtree.
* Do not apply `transition`, `::before`, or `::after` to every element with `*`.
* Do not put press, drag, scroll, or hover state on `<html>` or `<body>`.
* Write a runtime custom property on the element that reads it, not on `<html>`. Reset
  it to `initial` on the root of a large subtree that does not read it.
* Change an inherited property on the smallest element that needs it.
* Do not make the root of a large subtree a size query container.
* When you replace a selector, keep its specificity, and check every document that loads
  the stylesheet.

## Layout

* Do not read a layout property (`offsetWidth`, `scrollTop`, `getBoundingClientRect()`,
  `getComputedStyle()`, `innerText`, `focus()`) between DOM writes. Do all reads first,
  then all writes, and put the writes in `requestAnimationFrame`.
* Do not measure the DOM in a scroll or resize handler, in a Vue `watch` or `onUpdated`
  that then writes, or once for each row of a list. Use `ResizeObserver` and
  `IntersectionObserver`, or CSS with no JavaScript.
* Animate `transform` and `opacity` only.
* Mark scroll and touch listeners `{ passive: true }`, and throttle them to one run per
  frame.
* The skill's `references/layout-thrashing.md` lists more causes and fixes.

## Many elements

* Ask first whether the page can have fewer elements.
* Apply a state that covers thousands of elements only to those near the viewport, and
  attach the scroll listener only while the state is on.
* Before you adopt `content-visibility: auto`, compare `scrollHeight` and each block's
  `offsetTop` with and without it, and state the difference to the user.

## Reads

* Do not make the same request or IPC call with the same arguments twice in one screen
  change. Search for every caller of a data function before you add a cache for it.
* Read data again when it changes, not on each navigation.
* One component for each list item must not start one read for each item.
* Request only the rows and the depth that the screen shows.

## Evidence

* Measure on the slowest supported device with a production build. Do not report a time
  from jsdom, a dev server, or a hidden window.
* Fix a dependency's cost in the dependency.
* A performance fix returns the same data and paints the same pixels. Read every caller
  and input, keep the old path as the fallback of a fast path, and add a test that
  compares the two.
