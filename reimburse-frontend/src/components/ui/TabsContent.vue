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
  <div
    v-show="active"
    role="tabpanel"
    data-slot="tabs-content"
    :class="cn('flex-1 text-sm outline-none', $props.class)"
  >
    <slot />
  </div>
</template>
