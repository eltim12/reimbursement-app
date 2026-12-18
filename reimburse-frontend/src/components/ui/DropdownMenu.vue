<script setup>
import { onMounted, onUnmounted, provide, ref } from "vue";

const open = ref(false);
const rootEl = ref(null);
const contentEl = ref(null);

const setOpen = (value) => {
  open.value = value;
};

provide("dropdownMenu", {
  open,
  setOpen,
  rootEl,
  contentEl,
});

const onDocClick = (event) => {
  if (!open.value) return;
  if (rootEl.value?.contains(event.target)) return;
  if (contentEl.value?.contains(event.target)) return;
  open.value = false;
};

const onKeydown = (event) => {
  if (!open.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    open.value = false;
    rootEl.value?.querySelector("[data-slot='dropdown-menu-trigger']")?.focus();
  }
};

onMounted(() => {
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onKeydown);
});

onUnmounted(() => {
  document.removeEventListener("click", onDocClick);
  document.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <div ref="rootEl" data-slot="dropdown-menu" class="relative inline-flex">
    <slot />
  </div>
</template>
