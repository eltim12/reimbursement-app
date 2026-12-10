<script setup>
import { computed } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  variant: {
    type: String,
    default: "default",
  },
  size: {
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
    "group/item flex w-full flex-wrap items-center rounded-lg border text-sm outline-none transition-colors duration-100 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 [a]:transition-colors [a]:hover:bg-muted",
    {
      "border-transparent": props.variant === "default",
      "border-border": props.variant === "outline",
      "border-transparent bg-muted/50": props.variant === "muted",
      "gap-2.5 px-3 py-2.5": props.size === "default" || props.size === "sm",
      "gap-2 px-2.5 py-2": props.size === "xs",
    },
    props.class,
  ),
);
</script>

<template>
  <div
    role="listitem"
    data-slot="item"
    :data-variant="variant"
    :data-size="size"
    :class="classes"
  >
    <slot />
  </div>
</template>
