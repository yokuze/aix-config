# Style recalculation

On a page with a large DOM, style often costs more than layout. The browser restyles
only the elements that some rule says a change could affect. Each cause below makes one
small change affect thousands of elements.

Before you change a class, attribute, inline style, or custom property on an element
with many descendants, check which rules test it and how each selector ends, and whether
the property inherits. Then time the change.

## Chromium

| Cause | Effect | Fix |
| --- | --- | --- |
| An attribute selector on `class` before a descendant: `[class^='ui-'] *` | Any class change on any element restyles all of its descendants | A selector with no `class` attribute test and the same specificity, such as `:root:root *` |
| A class on element E and a rule that ends in `> *`, `> :not(...)` or a descendant `*` | A change of that class restyles every descendant of E | Put a class on each child that changes |
| State on `<html>` and a rule that ends in a bare tag: `:root[data-pressed] .card a` | Each change restyles every element with that tag | End the selector in a class. Keep press, drag, and scroll state off `<html>` |
| A runtime write of a custom property on an ancestor | Every element that inherits it restyles | Write it on the element that reads it, or reset it to `initial` on the root of the large subtree |
| An inherited property changed on a container: `user-select`, `color`, `visibility` | Every descendant restyles | Change it on the smallest element that needs it |
| `:has()` on an ancestor of a large subtree | A class change inside the subtree restyles the subtree | Set a class from JavaScript on the element that `:has()` would match |
| `transition` on every element from a `*` selector | Each restyle of each element costs more | Leave out elements that never change |
| Many rules that end in `> *` | Each one is tested against every element | Generate only the rules the page uses, or end them in a class |

Chromium decides what to restyle from the part of a selector after the last combinator.
A selector that ends in `*` or a bare tag does not narrow the set.

## WebKit

| Cause | Effect | Fix |
| --- | --- | --- |
| A custom property change on `<html>`, with many custom properties on `:root` | Far slower than the same change on another element | Write the property on an element below `<html>` |
| A width change on a size query container | Every descendant restyles | Put `container-type` on a small wrapper, not on the root of a large subtree |
| A rule that matches every `::before` and `::after` | WebKit resolves three styles for each element | Leave out elements that never show a pseudo-element |

A class change on an ancestor is fast in WebKit. It does not have the first Chromium
cause.

## Patterns

**Reset an inherited custom property at a boundary.** Check first that nothing inside
reads it.

```scss
.article {
   --layout-pane-inset: initial;
}
```

**Mark each element, not the parent.**

```scss
// Slow: a change of `is-dimming` restyles every descendant of `.list`.
.list.is-dimming > :not(.is-focused) { opacity: 0.5; }

// Fast: only the elements whose class changed restyle.
.list .is-dimmed { opacity: 0.5; }
```

Check `classList.contains` before each write, so an element that keeps its class is not
written.

**Apply a value with no transition.** Turn the transition off, apply the value, read a
computed style, then turn the transition on. Without the read the browser sees both
changes at once and the transition runs.

```ts
el.classList.add('no-transition');
el.classList.add('is-dimmed');
getComputedStyle(el).getPropertyValue('opacity');
el.classList.remove('no-transition');
```

**Keep specificity equal when you replace a selector**, and check every document that
loads the stylesheet. A second window can have other classes on `<html>`.

## Related costs

* `querySelector('#id')` is slow when the id exists more than once in the document, for
  example when a second copy of a view is mounted. `[id="..."]` is not.
* A layout read between writes forces a synchronous restyle. `long-frames.js` reports it
  as `forced`.
