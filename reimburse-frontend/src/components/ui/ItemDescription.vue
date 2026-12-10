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
    data-slot="item-description"
    :class="
      cn(
        'line-clamp-2 text-left text-sm font-normal leading-normal text-muted-foreground group-data-[size=xs]/item:text-xs [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary',
        $props.class,
      )
    "
  >
    <slot />
  </p>
</template>
