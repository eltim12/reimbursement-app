<script setup>
import { computed } from "vue";
import { Check, Circle } from "@lucide/vue";
import Progress from "@/components/ui/Progress.vue";
import { useI18n } from "@/composables/useI18n";
import { cn } from "@/lib/utils";

const props = defineProps({
  eyebrow: { type: String, required: true },
  title: { type: String, required: true },
  rows: { type: Array, default: () => [] },
  checklist: { type: Array, default: () => [] },
});

const { t } = useI18n();

const required = computed(() => props.checklist.filter((item) => !item.optional));
const done = computed(() => required.value.filter((item) => item.done).length);
const ready = computed(() => done.value === required.value.length);
const progress = computed(() =>
  required.value.length ? (done.value / required.value.length) * 100 : 100,
);
</script>

<template>
  <div class="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xs">
    <div class="bg-neutral-950 px-4 py-4 text-white">
      <p class="text-xs font-medium text-neutral-400">{{ eyebrow }}</p>
      <div class="mt-1 min-w-0 truncate font-mono text-[15px] font-semibold tracking-tight">
        {{ title }}
      </div>
    </div>
    <dl class="divide-y divide-neutral-100 px-4">
      <div
        v-for="row in rows"
        :key="row.label"
        class="flex items-start justify-between gap-3 py-2.5 text-sm"
      >
        <dt class="shrink-0 text-neutral-500">{{ row.label }}</dt>
        <dd class="min-w-0 text-right font-medium text-neutral-900">
          <span v-if="row.empty" class="text-neutral-400">—</span>
          <span v-else>{{ row.value }}</span>
        </dd>
      </div>
    </dl>
    <div class="border-t border-neutral-100 bg-neutral-50/70 px-4 py-3">
      <Progress :value="progress" :aria-label="t('purchasingMissing')">
        <div class="flex w-full items-center justify-between text-xs">
          <span :class="cn('font-medium', ready ? 'text-green-700' : 'text-neutral-700')">
            {{ ready ? t("purchasingReady") : t("purchasingMissing") }}
          </span>
          <span class="text-neutral-500 tabular-nums">{{ done }}/{{ required.length }}</span>
        </div>
      </Progress>
      <ul class="mt-3 space-y-1.5">
        <li
          v-for="item in checklist"
          :key="item.label"
          class="flex items-start gap-2 text-sm"
        >
          <span
            v-if="item.done"
            class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-green-600 text-white"
          >
            <Check class="size-3" aria-hidden="true" />
          </span>
          <Circle
            v-else-if="item.optional"
            class="mt-0.5 size-4 shrink-0 text-neutral-300"
            aria-hidden="true"
          />
          <span
            v-else
            class="mt-0.5 flex size-4 shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <span class="size-2 rounded-full bg-red-500" />
          </span>
          <span
            :class="
              cn(
                'min-w-0 flex-1',
                item.done ? 'text-neutral-700' : item.optional ? 'text-neutral-500' : 'text-neutral-900',
              )
            "
          >
            {{ item.label }}
            <span v-if="item.optional && !item.done" class="text-neutral-400">
              ({{ t("optional").toLowerCase() }})
            </span>
            <span class="sr-only">
              : {{ item.done ? t("purchasingCheckDone") : t("purchasingMissing") }}
            </span>
          </span>
          <span v-if="item.detail" class="shrink-0 text-xs text-neutral-500 tabular-nums">
            {{ item.detail }}
          </span>
        </li>
      </ul>
    </div>
    <div class="space-y-2 border-t border-neutral-100 p-4">
      <slot name="footer" />
    </div>
  </div>
</template>
