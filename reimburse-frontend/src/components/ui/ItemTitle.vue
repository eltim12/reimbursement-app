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
    data-slot="item-title"
    :class="
      cn(
        'line-clamp-1 flex w-fit items-center gap-2 text-sm font-medium leading-snug underline-offset-4',
        $props.class,
      )
    "
  >
    <slot />
  </div>
</template>
