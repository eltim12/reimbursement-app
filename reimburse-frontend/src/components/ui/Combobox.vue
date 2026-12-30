<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Check, ChevronsUpDown, Search, X } from "@lucide/vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  id: String,
  modelValue: {
    type: [String, Number, null],
    default: null,
  },
  items: {
    type: Array,
    default: () => [],
  },
  placeholder: {
    type: String,
    default: "Select…",
  },
  searchPlaceholder: {
    type: String,
    default: "Search…",
  },
  disabled: Boolean,
  emptyText: {
    type: String,
    default: "No results",
  },
  invalid: Boolean,
  showClear: Boolean,
  /** When true, parent owns filtering (server search); emit `search` on query change. */
  remote: Boolean,
  loading: Boolean,
  /** Let the typed text become the value when it is not already in the list. */
  creatable: Boolean,
  /** Prefix for the create row, shown as "prefix: typed". */
  createLabel: {
    type: String,
    default: "",
  },
});

const emit = defineEmits(["update:modelValue", "search"]);

const open = ref(false);
const query = ref("");
const highlight = ref(0);
const rootEl = ref(null);
const searchEl = ref(null);
const panelStyle = ref({});
let searchTimer = null;

const selectedLabel = computed(() => {
  const match = props.items.find((item) => item.value === props.modelValue);
  return match?.label ?? (props.modelValue || null);
});

const filteredItems = computed(() => {
  if (props.remote) return props.items;
  const q = query.value.trim().toLowerCase();
  if (!q) return props.items;
  return props.items.filter((item) => {
    const hay = [item.label, item.value, item.id, item.zh, item.description]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
});

const visibleItems = computed(() => {
  const items = filteredItems.value;
  const typed = query.value.trim();
  if (!props.creatable || !typed) return items;
  const known = items.some(
    (item) => String(item.label || item.value || "").trim().toLowerCase() === typed.toLowerCase(),
  );
  if (known) return items;
  const label = props.createLabel ? `${props.createLabel}: ${typed}` : typed;
  return [{ value: typed, label, created: true }, ...items];
});

const emitSearch = (value) => {
  if (!props.remote) return;
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    emit("search", String(value || "").trim());
  }, 250);
};

watch(query, (value) => {
  emitSearch(value);
});

const updatePosition = () => {
  if (!rootEl.value) return;
  const rect = rootEl.value.getBoundingClientRect();
  panelStyle.value = {
    position: "fixed",
    top: `${rect.bottom + 4}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    zIndex: 70,
  };
};

const setOpen = async (value) => {
  if (props.disabled) return;
  open.value = value;
  if (value) {
    query.value = "";
    highlight.value = 0;
    updatePosition();
    if (props.remote) emit("search", "");
    await nextTick();
    searchEl.value?.focus();
  }
};

const selectItem = (value) => {
  emit("update:modelValue", value);
  open.value = false;
  query.value = "";
};

const clearValue = (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (props.disabled) return;
  emit("update:modelValue", null);
  open.value = false;
  query.value = "";
};

const onDocClick = (e) => {
  if (!open.value) return;
  if (rootEl.value?.contains(e.target)) return;
  if (e.target.closest?.("[data-combobox-content]")) return;
  open.value = false;
};

const onSearchKeydown = (e) => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    highlight.value = Math.min(highlight.value + 1, Math.max(visibleItems.value.length - 1, 0));
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    highlight.value = Math.max(highlight.value - 1, 0);
  } else if (e.key === "Enter") {
    e.preventDefault();
    const item = visibleItems.value[highlight.value];
    if (item && !item.created) selectItem(item.value);
  } else if (e.key === "Escape") {
    open.value = false;
  }
};

const onKeydown = (e) => {
  if (e.key === "Escape") open.value = false;
};

watch(visibleItems, () => {
  highlight.value = 0;
});

const onScroll = () => {
  if (open.value) updatePosition();
};

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) open.value = false;
  },
);

onMounted(() => {
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onKeydown);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onScroll);
});

onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer);
  document.removeEventListener("click", onDocClick);
  document.removeEventListener("keydown", onKeydown);
  window.removeEventListener("scroll", onScroll, true);
  window.removeEventListener("resize", onScroll);
});
</script>

<template>
  <div ref="rootEl" class="relative w-full">
    <button
      :id="id"
      type="button"
      :disabled="disabled"
      :aria-invalid="invalid ? 'true' : undefined"
      :data-invalid="invalid ? 'true' : undefined"
      :class="
        cn(
          'flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-white px-3 text-left text-sm transition-colors',
          'hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400',
          'disabled:cursor-not-allowed disabled:opacity-50',
          !selectedLabel && 'text-neutral-400',
          invalid &&
            'border-red-500 text-neutral-900 hover:bg-red-50 focus-visible:border-red-500 focus-visible:ring-2 focus-visible:ring-red-500/20',
        )
      "
      @click="setOpen(!open)"
    >
      <span class="truncate">{{ selectedLabel || placeholder }}</span>
      <span class="flex shrink-0 items-center gap-1">
        <button
          v-if="showClear && modelValue != null && modelValue !== ''"
          type="button"
          class="inline-flex size-6 items-center justify-center rounded-md text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          :aria-label="placeholder"
          :disabled="disabled"
          @click="clearValue"
        >
          <X class="size-3.5" />
        </button>
        <ChevronsUpDown class="h-4 w-4 text-neutral-400" />
      </span>
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        data-combobox-content
        :style="panelStyle"
        class="overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-md"
      >
        <div class="relative border-b border-neutral-100 p-2">
          <Search
            class="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-neutral-400"
          />
          <input
            ref="searchEl"
            v-model="query"
            type="text"
            class="h-10 w-full rounded-md border border-neutral-200 bg-white pr-3 pl-9 text-base outline-none focus:ring-2 focus:ring-neutral-400"
            :placeholder="searchPlaceholder"
            @keydown.stop="onSearchKeydown"
          />
        </div>
        <div class="max-h-72 overflow-y-auto p-1">
          <button
            v-for="(item, index) in visibleItems"
            :key="`${item.created ? 'new:' : ''}${item.value}`"
            type="button"
            class="flex w-full items-start gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-neutral-100"
            :class="index === highlight ? 'bg-neutral-100' : ''"
            @mouseenter="highlight = index"
            @click="selectItem(item.value)"
          >
            <Check
              class="mt-0.5 h-4 w-4 shrink-0"
              :class="
                modelValue === item.value ? 'opacity-100' : 'opacity-0'
              "
            />
            <img
              v-if="item.image"
              :src="item.image"
              alt=""
              class="mt-0.5 size-10 shrink-0 rounded-md border border-neutral-200 object-cover"
            />
            <span class="min-w-0 flex-1 leading-snug">
              <span class="font-medium">{{ item.label }}</span>
              <span
                v-if="item.model"
                class="mt-0.5 block text-xs font-medium text-neutral-800"
              >
                {{ item.model }}
              </span>
              <span
                v-if="item.sku || item.stockText || item.description || item.unit"
                class="mt-0.5 block text-xs text-neutral-500"
              >
                <span v-if="item.sku" class="font-mono">{{ item.sku }}</span>
                <template v-if="item.sku && (item.unit || item.stockText)"> · </template>
                <span v-if="item.unit">{{ item.unit }}</span>
                <template v-if="item.unit && item.stockText"> · </template>
                <span v-if="item.stockText" class="tabular-nums">{{ item.stockText }}</span>
                <template v-if="!item.sku && item.description">{{ item.description }}</template>
              </span>
            </span>
          </button>
          <div
            v-if="visibleItems.length === 0"
            class="px-3 py-6 text-center text-sm text-neutral-500"
          >
            {{ loading ? "…" : emptyText }}
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
