<script setup>
import { cn } from "@/lib/utils";

const props = defineProps({
  class: {
    type: [String, Object, Array],
    default: "",
  },
});
</script>

<template>
  <div
    data-slot="dropdown-menu-separator"
    role="separator"
    :class="cn('-mx-1 my-1 h-px bg-neutral-200', props.class)"
  />
</template>
