<template>
  <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
    <div class="min-w-0 space-y-5">
      <slot />
    </div>
    <aside class="hidden min-w-0 lg:sticky lg:top-0 lg:block lg:self-start">
      <slot name="aside" />
    </aside>
    <div
      v-if="$slots.mobileBar"
      class="sticky bottom-0 z-10 -mx-4 -mb-4 border-t border-neutral-200 bg-white/95 px-4 py-3 backdrop-blur md:-mx-6 md:-mb-6 lg:hidden"
    >
      <slot name="mobileBar" />
    </div>
  </div>
</template>
