<script setup>
import { computed, inject, provide } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  value: {
    type: String,
    required: true,
  },
  disabled: Boolean,
  class: {
    type: [String, Object, Array],
    default: "",
  },
});

const accordion = inject("accordion");
const open = computed(() => accordion.isOpen(props.value));

function toggle() {
  if (props.disabled) return;
  accordion.toggle(props.value);
}

provide("accordion-item", { open, toggle, disabled: computed(() => props.disabled) });
</script>

<template>
  <div
    data-slot="accordion-item"
    :data-state="open ? 'open' : 'closed'"
    :data-disabled="disabled ? '' : undefined"
    :class="cn('not-last:border-b', $props.class)"
  >
    <slot />
  </div>
</template>
