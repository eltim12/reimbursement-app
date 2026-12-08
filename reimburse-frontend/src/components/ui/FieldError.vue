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
  <p
    role="alert"
    data-slot="field-error"
    :class="
      cn(
        'text-xs font-medium text-red-600 whitespace-pre-line',
        $props.class,
      )
    "
  >
    <slot />
  </p>
</template>
