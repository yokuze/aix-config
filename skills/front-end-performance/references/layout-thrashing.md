# Layout thrashing

A read of a layout property forces a synchronous layout when a DOM write came before it.
The properties include `offsetWidth`, `offsetHeight`, `offsetTop`, `clientWidth`,
`scrollTop`, `scrollHeight`, `getBoundingClientRect()`, `getComputedStyle()`,
`innerText`, and `focus()`.

## Common causes

* Reads and writes that alternate in a loop. `el.style.width = el.offsetWidth + 10 + 'px'`
  inside a `forEach` runs one layout for each item.
* A Vue `watch` or `onUpdated` that measures the DOM, writes, and then triggers another
  update.
* A list component that measures each row.
* A third-party positioning library that runs on every frame.

## How to avoid it

* Do all reads first, then do all writes.
* Put DOM writes in `requestAnimationFrame`, and do reads before the frame or right after
  a write batch.
* Cache measured values. Do not measure the same element again in the same frame.
* Use `ResizeObserver` and `IntersectionObserver` instead of measuring in scroll or resize
  handlers. In Vue, use `useResizeObserver`, `useElementSize`, and
  `useIntersectionObserver`.
* Better, find a solution that does not require JavaScript. Consider progressive
  enhancement for a non-essential feature that needs a CSS feature outside the project's
  browserslist range and that degrades gracefully.
* Animate `transform` and `opacity` only. An animation of `top`, `left`, `width`,
  `height`, or `margin` triggers layout on every frame.
* Change one class instead of setting several style properties one at a time.
* Build large DOM changes off-document, for example in a `DocumentFragment`, then insert
  them once.
* Use `contain: layout` or `content-visibility: auto` to limit how far a layout change
  spreads.
* Mark scroll and touch listeners `{ passive: true }`, and throttle them to one run per
  frame.

## How to find it

In the Chrome DevTools Performance panel, look for purple "Layout" blocks with a "Forced
reflow" warning, or the "Recalculate Style" then "Layout" pattern repeated inside one
task. `scripts/long-frames.js` reports the forced time as `scripts[].forced`.
