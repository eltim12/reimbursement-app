<script setup>
import { Check } from "@lucide/vue";
import Badge from "@/components/ui/Badge.vue";
import { useI18n } from "@/composables/useI18n";
import { cn } from "@/lib/utils";

defineProps({
  step: { type: Number, required: true },
  title: { type: String, required: true },
  description: { type: String, default: "" },
  done: Boolean,
  optional: Boolean,
});

const { t } = useI18n();
const titleId = `form-section-${Math.random().toString(36).slice(2, 9)}`;
</script>

<template>
  <section
    :aria-labelledby="titleId"
    class="rounded-xl border border-neutral-200 bg-white shadow-xs"
  >
    <header class="flex items-start gap-3 border-b border-neutral-100 px-4 py-4 sm:px-5">
      <span
        aria-hidden="true"
        :class="
          cn(
            'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
            done
              ? 'bg-green-600 text-white'
              : optional
                ? 'border border-neutral-300 text-neutral-500'
                : 'bg-neutral-900 text-white',
          )
        "
      >
        <Check v-if="done" class="size-4" />
        <template v-else>{{ step }}</template>
      </span>
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <h2 :id="titleId" class="text-base font-semibold text-neutral-900">
            {{ title }}
          </h2>
          <Badge v-if="optional" variant="outline" class="text-neutral-500">
            {{ t("optional") }}
          </Badge>
        </div>
        <p v-if="description" class="mt-0.5 text-sm text-neutral-500">
          {{ description }}
        </p>
      </div>
      <div v-if="$slots.actions" class="shrink-0">
        <slot name="actions" />
      </div>
    </header>
    <div class="px-4 py-4 sm:px-5 sm:py-5">
      <slot />
    </div>
  </section>
</template>
