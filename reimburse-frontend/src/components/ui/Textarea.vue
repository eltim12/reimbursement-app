<script setup>
import { computed, useAttrs } from "vue";
import { cn } from "@/lib/utils";

defineOptions({ inheritAttrs: false });

const props = defineProps({
  modelValue: { type: String, default: "" },
  placeholder: String,
  disabled: Boolean,
  rows: { type: [Number, String], default: 2 },
  invalid: Boolean,
  class: { type: [String, Object, Array], default: "" },
});

defineEmits(["update:modelValue"]);

const attrs = useAttrs();
const isInvalid = computed(() => {
  if (props.invalid) return true;
  const value = attrs["aria-invalid"];
  return value === true || value === "" || value === "true";
});
</script>

<template>
  <textarea
    v-bind="attrs"
    :value="modelValue"
    :placeholder="placeholder"
    :disabled="disabled"
    :rows="rows"
    :aria-invalid="isInvalid ? 'true' : undefined"
    :data-invalid="isInvalid ? 'true' : undefined"
    :class="
      cn(
        'flex min-h-16 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-base text-neutral-900 placeholder:text-neutral-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 disabled:cursor-not-allowed disabled:opacity-50',
        isInvalid && 'border-red-500 focus-visible:border-red-500 focus-visible:ring-red-500/20',
        $props.class,
      )
    "
    @input="$emit('update:modelValue', $event.target.value)"
  />
</template>
