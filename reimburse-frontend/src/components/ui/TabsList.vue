<script setup>
import { cn } from "@/lib/utils";

defineProps({
  class: {
    type: [String, Object, Array],
    default: "",
  },
});
</script>

<template>
  <div
    role="tablist"
    data-slot="tabs-list"
    :class="
      cn(
        'inline-flex h-8 w-fit items-center justify-center rounded-lg bg-neutral-100 p-[3px] text-neutral-500',
        $props.class,
      )
    "
  >
    <slot />
  </div>
</template>
