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
  orientation: {
    type: String,
    default: "horizontal",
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
const orientation = computed(() =>
  props.orientation === "vertical" ? "vertical" : "horizontal",
);

provide("tabs", { selected, set, orientation });
</script>

<template>
  <div
    data-slot="tabs"
    :data-orientation="orientation"
    :class="cn('group/tabs flex gap-2 data-horizontal:flex-col', $props.class)"
  >
    <slot />
  </div>
</template>
