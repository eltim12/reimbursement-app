<script setup>
import { cn } from "@/lib/utils";

const props = defineProps({
  variant: {
    type: String,
    default: "default",
  },
  class: {
    type: [String, Object, Array],
    default: "",
  },
});

const listClass = {
  default: "bg-muted",
  line: "gap-1 bg-transparent",
};

function onKeydown(event) {
  const vertical =
    event.currentTarget.closest("[data-orientation]")?.dataset.orientation === "vertical";
  const nextKey = vertical ? "ArrowDown" : "ArrowRight";
  const prevKey = vertical ? "ArrowUp" : "ArrowLeft";
  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
    return;
  }
  const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]:not([disabled])')];
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  let next = index;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = tabs.length - 1;
  else if (event.key === nextKey) next = (index + 1) % tabs.length;
  else if (event.key === prevKey) next = (index - 1 + tabs.length) % tabs.length;
  else return;
  event.preventDefault();
  tabs[next]?.focus();
  tabs[next]?.click();
}
</script>

<template>
  <div
    role="tablist"
    data-slot="tabs-list"
    :data-variant="props.variant === 'line' ? 'line' : 'default'"
    :class="
      cn(
        'group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none',
        listClass[props.variant === 'line' ? 'line' : 'default'],
        $props.class,
      )
    "
    @keydown="onKeydown"
  >
    <slot />
  </div>
</template>
