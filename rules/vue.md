---
paths:
  - "**/*.vue"
---

Assume Vue 3.5+ with the Composition API and SFCs unless `package.json` indicates
otherwise.

* ABSOLUTELY DO NOT use `v-html` with unsanitized input

## SFC structure

Block order:

   1. `<template>`
   2. `<script lang="ts">`: export every public interface, type alias, and constant here,
      because `<script setup>` cannot export them to consumers
   3. `<script setup lang="ts">`: component logic
   4. `<style lang="scss">`: theme CSS variables, non-scoped so theme switching works
      globally
   5. `<style lang="scss" scoped>`: component styles

```ts
import MyComponent, { type MyComponentProps } from './MyComponent.vue';
```

## Props

Export the props interface from the non-setup `<script>`. Pass it to `defineProps<T>()`:

```vue
<script lang="ts">
export interface ButtonProps {
   disabled?: boolean;
   appearance?: 'subdued' | 'link' | 'outline' | 'fill';
}
</script>

<script setup lang="ts">
const props = withDefaults(defineProps<ButtonProps>(), {
   disabled: false,
   appearance: 'subdued',
});
</script>
```

For mutually exclusive props, export a union of interfaces. Use `never` to exclude invalid
combinations:

```ts
export interface IconOnlyButtonProps extends BaseButtonProps {
   icon: IconName;
   label?: never;
   ariaLabel: string; // Required when no visible label
}

export interface LabelOnlyButtonProps extends BaseButtonProps {
   icon?: never;
   label: string;
   ariaLabel?: string;
}

export type ButtonProps = IconOnlyButtonProps | LabelOnlyButtonProps;
```

Use `defineModel` for v-model bindings, then bind it with `v-model="modelValue"`:

```ts
const modelValue = defineModel<boolean>({ default: false });
```

## Emits

Unlike props and slots, emits may be typed inline:

```ts
defineEmits<{
   'update:selected': [value: boolean];
   select: [event: Event];
}>();
```

## Slots

Export the slots interface from the non-setup `<script>`. Pass it to `defineSlots<T>()`:

```ts
export interface CardSlots {
   default?: never;
   actions?: () => unknown;
   title?: (props: { title: string; className: string; id: string }) => unknown;
}
```

Pass CSS classes and internal state to slot content with `v-bind`. Render a wrapper
element only when its slot is filled, with `$slots` or `useSlots()`:

```vue
<slot name="title" v-bind="{ title, className: cardCSSClasses.cardTitle, id: titleID }">
   <h3 :id="titleID" :class="cardCSSClasses.cardTitle">{{ title }}</h3>
</slot>

<div v-if="$slots.actions" class="card-actions">
   <slot name="actions" />
</div>
```

## VueUse

Use `@vueuse/core` (and `@vueuse/components` if installed) instead of raw browser APIs.
Its composables clean up on unmount and are SSR-safe.

* `addEventListener` / `removeEventListener`: `useEventListener()`
* `setTimeout` / `clearTimeout`: `useTimeoutFn()`
* `setInterval` / `clearInterval`: `useIntervalFn()`
* `new ResizeObserver()`: `useResizeObserver()`
* `new IntersectionObserver()`: `useIntersectionObserver()`
* `window.matchMedia()`: `useMediaQuery()`
* Manual scroll position tracking: `useScroll()`
* `lodash.debounce` / hand-rolled debounce: `useDebounceFn()`
* `getComputedStyle` / manual CSS variable reads: `useCssVar()`
* Also common: `onClickOutside()`, `useElementSize()`, `useFocusTrap()`, `useVModel()`

## Template refs

```ts
const thumbnail = useTemplateRef<typeof Thumbnail>('thumbnail');
```

## Component composition

Use `<component :is>` to choose the element type from props:

```vue
<component :is="props.href ? 'a' : 'button'" v-bind="attrs">
   <slot />
</component>
```

With a headless component library (e.g. Reka UI, Radix Vue), consider its `<Primitive>`
component for root elements. Its `asChild` prop composes without an extra wrapper element.

To control which element receives `$attrs`, call `defineOptions({ inheritAttrs: false })`
and bind them yourself:

```vue
<div>
   <button v-bind="{ ...$attrs, onClick: undefined }" />
</div>
```

## Component index

Export each component from the component index twice. The wildcard re-exports its types:

```ts
export * from './Button.vue';
export { default as Button } from './Button.vue';
```

## Accessibility

* Give interactive components the appropriate ARIA attributes (`role`, `aria-label`,
  `aria-pressed`, `aria-disabled`, `tabindex`, etc.)
* Icon-only buttons require an `ariaLabel` prop. Enforce it with discriminated union props
* Label form controls with `<label for>`, or with `aria-labelledby` when the label is
  outside the component
* Use the `.sr-only` utility class for screen-reader-only content
* Pair click handlers with keyboard handlers (`@keydown.enter`, `@keydown.space`)

## Server-side rendering (SSR)

If the component library must render in both the browser and Node.js:

* Do not access `window`, `document`, `navigator`, or other browser globals at the top
  level of `<script setup>`. Access them in `onMounted` or after a
  `typeof window !== 'undefined'` check
* Prefer VueUse composables
* Every custom directive must implement `getSSRProps`, so the SSR renderer can output its
  attributes without a DOM:

```ts
export const vMyDirective = {
   beforeMount(el, binding) {
      el.setAttribute('data-x', binding.value);
   },
   getSSRProps(binding) {
      return { 'data-x': binding.value };
   },
} satisfies ObjectDirective;
```

## Template format

```vue
<ComponentName :prop-1="value" :prop-2="value" :long-prop-name="value" @event="handler">
</ComponentName>
```

## Browser support

Run `npx -y browserslist` to list the supported browsers if they are not documented.
