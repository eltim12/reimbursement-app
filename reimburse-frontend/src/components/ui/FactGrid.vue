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
  <dl :class="cn('grid gap-x-6 gap-y-3 sm:grid-cols-2', $props.class)">
    <slot />
  </dl>
</template>
