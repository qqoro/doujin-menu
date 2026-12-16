<script setup lang="ts">
import { retryDelay, withRetryParam } from "@/lib/remotePage";
import { onUnmounted, ref, watch } from "vue";

/**
 * 작은 이미지를 화면 크기로 늘려 먼저 보여 주고, 큰 이미지가 다 받아지면 바꿔 끼운다.
 * 큰 이미지를 끝내 못 받으면 늘린 작은 이미지가 그대로 남는다.
 */
const props = withDefaults(
  defineProps<{
    thumb: string;
    full: string;
    alt?: string;
    retries?: number;
  }>(),
  { alt: "", retries: 3 },
);

const shown = ref(props.thumb);

let loader: HTMLImageElement | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

const stop = () => {
  if (loader) loader.onload = loader.onerror = null;
  loader = null;
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
};

const load = (attempt: number) => {
  const image = new Image();
  loader = image;
  const src = withRetryParam(props.full, attempt);
  image.onload = () => {
    if (loader === image) shown.value = src;
  };
  image.onerror = () => {
    if (loader !== image || attempt >= props.retries) return;
    retryTimer = setTimeout(() => load(attempt + 1), retryDelay(attempt));
  };
  image.src = src;
};

watch(
  () => [props.thumb, props.full] as const,
  () => {
    stop();
    shown.value = props.thumb;
    load(0);
  },
  { immediate: true },
);

onUnmounted(stop);
</script>

<template>
  <img :src="shown" :alt="alt" class="h-full w-auto" />
</template>
