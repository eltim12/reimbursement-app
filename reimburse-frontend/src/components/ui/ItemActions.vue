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
  <div data-slot="item-actions" :class="cn('flex items-center gap-2', $props.class)">
    <slot />
  </div>
</template>
