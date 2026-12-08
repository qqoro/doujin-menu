<script setup lang="ts">
import { Icon } from "@iconify/vue";

defineProps<{
  checked: boolean;
  /** 하나라도 선택돼 있으면 호버하지 않아도 보인다 */
  selecting: boolean;
}>();
</script>

<template>
  <!--
    평소에는 카드에 호버할 때만 보인다. 부모 카드에 `group`이 있어야 한다.
    Tailwind 4의 hover 변형은 `(hover: hover)`에서만 걸리므로, 터치 기기에서는
    길게 눌러 선택을 시작하기 전까지 보이지 않는다.
  -->
  <button
    type="button"
    role="checkbox"
    aria-label="선택"
    :aria-checked="checked"
    class="flex size-6 items-center justify-center rounded-md border-2 transition-[opacity,background-color] focus-visible:opacity-100"
    :class="[
      checked
        ? 'bg-primary border-primary text-primary-foreground'
        : 'hover:bg-primary/60 border-white/85 bg-black/40 text-transparent',
      selecting ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
    ]"
  >
    <Icon icon="solar:unread-linear" class="size-4" />
  </button>
</template>
