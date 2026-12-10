<script setup>
import { cn } from "@/lib/utils";

defineProps({
  label: {
    type: String,
    required: true,
  },
  wide: Boolean,
  class: {
    type: [String, Object, Array],
    default: "",
  },
});
</script>

<template>
  <div :class="cn('min-w-0', wide ? 'sm:col-span-2' : '', $props.class)">
    <dt class="text-xs font-medium text-neutral-500">{{ label }}</dt>
    <dd class="mt-0.5 min-w-0 text-sm text-neutral-900">
      <slot />
    </dd>
  </div>
</template>
