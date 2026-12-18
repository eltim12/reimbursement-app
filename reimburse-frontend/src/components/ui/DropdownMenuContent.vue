<script setup>
import { inject, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps({
  class: {
    type: [String, Object, Array],
    default: "",
  },
  align: {
    type: String,
    default: "end",
  },
  sideOffset: {
    type: Number,
    default: 4,
  },
});

const menu = inject("dropdownMenu");
const panelEl = ref(null);
const panelStyle = ref({});

const updatePosition = () => {
  const root = menu?.rootEl?.value;
  if (!root) return;
  const rect = root.getBoundingClientRect();
  const width = panelEl.value?.offsetWidth || 160;
  const height = panelEl.value?.offsetHeight || 0;
  const spaceBelow = window.innerHeight - rect.bottom;
  const openUp = height > 0 && spaceBelow < height + props.sideOffset && rect.top > height;
  let left = props.align === "end" ? rect.right - width : rect.left;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  panelStyle.value = {
    position: "fixed",
    top: openUp ? `${rect.top - height - props.sideOffset}px` : `${rect.bottom + props.sideOffset}px`,
    left: `${left}px`,
    zIndex: 70,
  };
};

const focusItem = (index) => {
  const items = [...(panelEl.value?.querySelectorAll("[data-slot='dropdown-menu-item']:not([disabled])") || [])];
  if (!items.length) return;
  const next = (index + items.length) % items.length;
  items[next]?.focus();
};

const onMenuKeydown = (event) => {
  const items = [...(panelEl.value?.querySelectorAll("[data-slot='dropdown-menu-item']:not([disabled])") || [])];
  const current = items.indexOf(document.activeElement);
  if (event.key === "ArrowDown") {
    event.preventDefault();
    focusItem(current + 1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    focusItem(current - 1);
  } else if (event.key === "Home") {
    event.preventDefault();
    focusItem(0);
  } else if (event.key === "End") {
    event.preventDefault();
    focusItem(items.length - 1);
  }
};

watch(
  () => menu.open.value,
  async (isOpen) => {
    if (!isOpen) return;
    await nextTick();
    menu.contentEl.value = panelEl.value;
    updatePosition();
    await nextTick();
    updatePosition();
    focusItem(0);
  },
);

const onScroll = () => {
  if (menu.open.value) updatePosition();
};

onMounted(() => {
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onScroll);
});

onUnmounted(() => {
  window.removeEventListener("scroll", onScroll, true);
  window.removeEventListener("resize", onScroll);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="menu.open.value"
      ref="panelEl"
      data-slot="dropdown-menu-content"
      role="menu"
      :style="panelStyle"
      :class="
        cn(
          'z-50 min-w-36 overflow-hidden rounded-lg bg-white p-1 text-neutral-900 shadow-md ring-1 ring-neutral-900/10 outline-none',
          props.class,
        )
      "
      @keydown="onMenuKeydown"
    >
      <slot />
    </div>
  </Teleport>
</template>
