<script setup>
import { computed, provide, ref, watch } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  multiple: Boolean,
  modelValue: {
    type: [String, Array],
    default: undefined,
  },
  defaultValue: {
    type: [String, Array],
    default: undefined,
  },
  class: {
    type: [String, Object, Array],
    default: "",
  },
});

const emit = defineEmits(["update:modelValue"]);

const uncontrolled = ref(initialValue());

function initialValue() {
  const source = props.modelValue !== undefined ? props.modelValue : props.defaultValue;
  if (props.multiple) return Array.isArray(source) ? [...source] : source ? [source] : [];
  return Array.isArray(source) ? source[0] ?? null : source ?? null;
}

watch(
  () => props.modelValue,
  (value) => {
    if (value === undefined) return;
    uncontrolled.value = props.multiple
      ? Array.isArray(value)
        ? [...value]
        : value
          ? [value]
          : []
      : Array.isArray(value)
        ? value[0] ?? null
        : value ?? null;
  },
);

const open = computed(() => uncontrolled.value);

function isOpen(value) {
  return props.multiple ? open.value.includes(value) : open.value === value;
}

function toggle(value) {
  let next;
  if (props.multiple) {
    const list = [...open.value];
    const index = list.indexOf(value);
    if (index >= 0) list.splice(index, 1);
    else list.push(value);
    next = list;
  } else {
    next = open.value === value ? null : value;
  }
  uncontrolled.value = next;
  emit("update:modelValue", next);
}

provide("accordion", { isOpen, toggle });
</script>

<template>
  <div data-slot="accordion" :class="cn('flex w-full flex-col', $props.class)">
    <slot />
  </div>
</template>
