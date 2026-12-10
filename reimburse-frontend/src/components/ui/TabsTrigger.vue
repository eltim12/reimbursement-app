<script setup>
import { computed, inject } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  value: {
    type: String,
    required: true,
  },
  class: {
    type: [String, Object, Array],
    default: "",
  },
});

const tabs = inject("tabs");
const active = computed(() => tabs.selected.value === props.value);
</script>

<template>
  <button
    type="button"
    role="tab"
    data-slot="tabs-trigger"
    :aria-selected="active"
    :class="
      cn(
        'inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-2.5 text-sm font-medium whitespace-nowrap text-neutral-500 transition-[background-color,color,box-shadow] duration-150 hover:text-neutral-900 focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:outline-none',
        active ? 'bg-white text-neutral-900 shadow-sm' : '',
        $props.class,
      )
    "
    @click="tabs.set(value)"
  >
    <slot />
  </button>
</template>
