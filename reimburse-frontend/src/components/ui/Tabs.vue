<script setup>
import { computed, provide, ref, watch } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  modelValue: {
    type: String,
    default: undefined,
  },
  defaultValue: {
    type: String,
    default: "",
  },
  class: {
    type: [String, Object, Array],
    default: "",
  },
});

const emit = defineEmits(["update:modelValue"]);
const current = ref(props.modelValue ?? props.defaultValue);

watch(
  () => props.modelValue,
  (value) => {
    if (value != null) current.value = value;
  },
);

function set(value) {
  current.value = value;
  emit("update:modelValue", value);
}

const selected = computed(() => current.value);
provide("tabs", { selected, set });
</script>

<template>
  <div data-slot="tabs" :class="cn('flex flex-col gap-2', $props.class)">
    <slot />
  </div>
</template>
