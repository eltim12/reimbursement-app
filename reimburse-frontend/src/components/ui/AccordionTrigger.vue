<script setup>
import { inject } from "vue";
import { ChevronDown, ChevronUp } from "@lucide/vue";
import { cn } from "@/lib/utils";

defineProps({
  class: {
    type: [String, Object, Array],
    default: "",
  },
});

const item = inject("accordion-item");
</script>

<template>
  <h3 class="flex">
    <button
      type="button"
      data-slot="accordion-trigger"
      :aria-expanded="item.open.value"
      :data-state="item.open.value ? 'open' : 'closed'"
      :disabled="item.disabled.value"
      :class="
        cn(
          'group/accordion-trigger relative flex flex-1 items-start justify-between rounded-lg border border-transparent py-2.5 text-left text-sm font-medium transition-all outline-none hover:underline focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50',
          $props.class,
        )
      "
      @click="item.toggle"
    >
      <span class="min-w-0 flex-1">
        <slot />
      </span>
      <ChevronDown
        data-slot="accordion-trigger-icon"
        class="pointer-events-none size-4 shrink-0 text-muted-foreground group-aria-expanded/accordion-trigger:hidden"
      />
      <ChevronUp
        data-slot="accordion-trigger-icon"
        class="pointer-events-none hidden size-4 shrink-0 text-muted-foreground group-aria-expanded/accordion-trigger:inline"
      />
    </button>
  </h3>
</template>
