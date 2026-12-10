<script setup>
import { computed } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  variant: {
    type: String,
    default: "default",
  },
  class: {
    type: [String, Object, Array],
    default: "",
  },
});

const classes = computed(() =>
  cn(
    "flex shrink-0 items-center justify-center gap-2 group-has-data-[slot=item-description]/item:translate-y-0.5 group-has-data-[slot=item-description]/item:self-start [&_svg]:pointer-events-none",
    {
      "bg-transparent": props.variant === "default",
      "[&_svg:not([class*='size-'])]:size-4": props.variant === "icon",
      "size-10 overflow-hidden rounded-sm group-data-[size=sm]/item:size-8 group-data-[size=xs]/item:size-6 [&_img]:size-full [&_img]:object-cover":
        props.variant === "image",
    },
    props.class,
  ),
);
</script>

<template>
  <div data-slot="item-media" :data-variant="variant" :class="classes">
    <slot />
  </div>
</template>
