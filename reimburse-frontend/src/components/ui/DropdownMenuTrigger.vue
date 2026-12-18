<script setup>
import { inject } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  class: {
    type: [String, Object, Array],
    default: "",
  },
  disabled: Boolean,
});

const menu = inject("dropdownMenu");

const toggle = (event) => {
  event.stopPropagation();
  if (props.disabled) return;
  menu.setOpen(!menu.open.value);
};

const onKeydown = (event) => {
  if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    event.stopPropagation();
    if (props.disabled) return;
    menu.setOpen(true);
  }
};
</script>

<template>
  <button
    type="button"
    data-slot="dropdown-menu-trigger"
    aria-haspopup="menu"
    :aria-expanded="menu.open.value"
    :disabled="disabled"
    :class="
      cn(
        'inline-flex items-center justify-center rounded-lg transition-[transform,background-color,color] duration-150 ease-out active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 disabled:pointer-events-none disabled:opacity-50',
        props.class,
      )
    "
    @click="toggle"
    @keydown="onKeydown"
  >
    <slot />
  </button>
</template>
