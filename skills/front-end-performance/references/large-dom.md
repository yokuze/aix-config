# Large DOMs

A page that wraps each word in an element, or renders a long list with no virtual
scroll, can have tens or hundreds of thousands of elements. Costs that do not show on a
small page decide its speed.

Ask first whether the page can have fewer elements: a virtual list, pagination, or
rendering off-screen sections later. Use the rest of this file when the elements must
exist.

## Work for each element

* **Accessibility tree.** When it is on, every DOM change also updates it. Check that it
  is on only when an assistive tool needs it. On Android a system service can turn it
  on. See the `tauri-performance` skill.
* **Transitions and pseudo-elements** from a `*` selector. Leave out elements that never
  change or never show one.
* **Sanitizing.** Sanitize before a step that adds elements, such as wrapping each word.
* **Insertion.** One `innerHTML` write or one fragment, not one insert for each block.
* **Script.** A lookup or a layout read inside a loop over all elements is quadratic.
  Build a `Map` once, and read layout once.

## A change on thousands of elements

Some state must apply to many elements, such as "dim every paragraph except one".

* A class on the container with a `> :not()` rule restyles the whole subtree.
* An inherited property on the container (`color`, `visibility`) restyles every
  descendant.
* A class on each element costs time for each element, and more with a transition.

No CSS property makes this cheap for every element. The fast version changes only the
elements near the viewport:

1. Use it only above a child count where the plain version is slow. Below it, change
   every child, with no scroll listener.
2. Find the first and last child near the viewport with a binary search on
   `getBoundingClientRect()`. That needs children in block flow, in document order.
3. Add a margin of several viewport heights. Browsers paint content outside the viewport
   before a scroll gets there.
4. Count a child with no box as inside the range.
5. On `scroll` and in a `ResizeObserver` callback, search again and change only the
   children that entered or left. Both run before the frame paints.
6. Attach the listeners only while the state is on.
7. A child that enters the range changes with no transition.
8. Remember the last range, so a scroll jump can clear it.

Test with a fast scroll that every child in the viewport has the class on each frame.

## `content-visibility: auto`

It lets the browser skip off-screen blocks. Check these before you adopt it, and state
the trade-offs to the user:

* With an estimated `contain-intrinsic-size` the scroll height changes. Scroll position
  restore by pixel breaks.
* To keep the height, give each block `contain-intrinsic-size: auto 1px`, let the page
  lay out once, then add `content-visibility: auto`. Compare `scrollHeight` and every
  block's `offsetTop` with and without it. A 1 px difference on some blocks is possible.
* After a width change, skipped blocks keep their remembered size. Turn skipping off,
  lay out, then turn it on.
* It adds layout, style, and paint containment to each block, also on screen. That
  changes float wrapping, clips ink outside the padding box, and scopes counters.
* It does not help a change of a property on each block element itself, such as
  `opacity`.
* Measure WebKit separately. It may show no gain.
