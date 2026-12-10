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
    role="separator"
    aria-orientation="horizontal"
    data-slot="item-separator"
    :class="cn('my-2 h-px w-full shrink-0 bg-border', $props.class)"
  />
</template>
