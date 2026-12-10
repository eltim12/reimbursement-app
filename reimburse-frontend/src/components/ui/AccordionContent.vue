<script setup>
import { inject } from "vue";
import { cn } from "@/lib/utils";

defineProps({
  class: {
    type: [String, Object, Array],
    default: "",
  },
});

const item = inject("accordion-item");

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function finishAfter(el, name, done) {
  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    el.removeEventListener("animationend", onEnd);
    window.clearTimeout(timer);
    done();
  };
  const onEnd = (event) => {
    if (event.target !== el || event.animationName !== name) return;
    finish();
  };
  el.addEventListener("animationend", onEnd);
  const timer = window.setTimeout(finish, 250);
}

function onEnter(el, done) {
  const height = el.scrollHeight;
  el.style.overflow = "hidden";
  el.style.setProperty("--accordion-panel-height", `${height}px`);
  if (prefersReducedMotion() || height === 0) {
    el.style.height = "auto";
    done();
    return;
  }
  el.style.height = "0px";
  void el.offsetHeight;
  finishAfter(el, "accordion-down", done);
  el.style.animation = "accordion-down 0.2s ease-out";
}

function onAfterEnter(el) {
  el.style.animation = "";
  el.style.height = "auto";
  el.style.overflow = "";
}

function onLeave(el, done) {
  const height = el.scrollHeight;
  el.style.overflow = "hidden";
  el.style.setProperty("--accordion-panel-height", `${height}px`);
  el.style.height = `${height}px`;
  if (prefersReducedMotion() || height === 0) {
    done();
    return;
  }
  void el.offsetHeight;
  finishAfter(el, "accordion-up", done);
  el.style.animation = "accordion-up 0.2s ease-out";
}
</script>

<template>
  <Transition :css="false" @enter="onEnter" @after-enter="onAfterEnter" @leave="onLeave">
    <div
      v-if="item.open.value"
      data-slot="accordion-content"
      class="overflow-hidden text-sm"
    >
      <div :class="cn('pt-0 pb-2.5', $props.class)">
        <slot />
      </div>
    </div>
  </Transition>
</template>
