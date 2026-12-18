<script setup>
import { inject } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  class: {
    type: [String, Object, Array],
    default: "",
  },
  variant: {
    type: String,
    default: "default",
  },
  disabled: Boolean,
});

const emit = defineEmits(["select"]);
const menu = inject("dropdownMenu");

const onSelect = (event) => {
  event.stopPropagation();
  if (props.disabled) return;
  emit("select", event);
  menu.setOpen(false);
};
</script>

<template>
  <button
    type="button"
    role="menuitem"
    data-slot="dropdown-menu-item"
    :data-variant="variant"
    :disabled="disabled"
    :class="
      cn(
        'relative flex w-full cursor-default items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm outline-hidden select-none focus:bg-neutral-100 focus:text-neutral-900 data-[variant=destructive]:text-red-600 data-[variant=destructive]:focus:bg-red-50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
        props.class,
      )
    "
    @click="onSelect"
  >
    <slot />
  </button>
</template>
