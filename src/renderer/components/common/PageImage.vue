<script setup lang="ts">
import { retryDelay, withRetryParam } from "@/lib/remotePage";
import { computed, onUnmounted, ref, watch } from "vue";

/**
 * 책·갤러리 페이지 한 장. 로컬 프로토콜이든 원격이든 주소만 받는다.
 *
 * 루트가 `<img>` 하나다. 뷰어는 줌·맞춤 클래스를 `<img>`에 직접 걸고 웹툰
 * 모드는 `<img>`의 위치로 현재 페이지를 계산하므로, 감싸는 요소를 두면 그
 * 계산이 전부 어긋난다. 스켈레톤도 같은 요소의 배경으로 그린다.
 */
const props = withDefaults(
  defineProps<{
    src: string | null | undefined;
    alt?: string;
    /** 그릴 그림이 아직 없을 때 자리의 가로/세로 비율. 로딩되면 이미지 비율이 이긴다 */
    ratio?: number;
    /** 그릴 그림이 아직 없을 때만 붙는 클래스. 크기 없는 자리에 높이를 잡아 준다 */
    placeholderClass?: string;
    lazy?: boolean;
    /** 실패했을 때 다시 받는 횟수. 로컬 페이지는 다시 받아도 같으므로 기본은 0 */
    retries?: number;
  }>(),
  {
    alt: "",
    ratio: undefined,
    placeholderClass: "",
    lazy: false,
    retries: 0,
  },
);

/** 로컬 페이지는 이 안에 뜨므로 스켈레톤이 깜빡이지 않는다 */
const SKELETON_DELAY = 150;

const attempt = ref(0);
/** 이 요소가 그림을 그리고 있는지. 다음 장을 받는 동안에도 앞 장이 남아 있다 */
const painted = ref(false);
const waiting = ref(false);

let skeletonTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

const clearTimers = () => {
  if (skeletonTimer !== null) clearTimeout(skeletonTimer);
  if (retryTimer !== null) clearTimeout(retryTimer);
  skeletonTimer = null;
  retryTimer = null;
};

watch(
  () => props.src,
  (src) => {
    clearTimers();
    attempt.value = 0;
    if (!src) {
      painted.value = false;
      waiting.value = false;
      return;
    }
    skeletonTimer = setTimeout(() => {
      waiting.value = true;
    }, SKELETON_DELAY);
  },
  { immediate: true },
);

const resolvedSrc = computed(() =>
  props.src ? withRetryParam(props.src, attempt.value) : undefined,
);

/**
 * 스켈레톤을 페이지 모양으로 잘라내는 마스크.
 *
 * 뷰어의 화면 맞춤은 상자를 창 크기로 잡고 그림만 `object-contain`으로 넣는다.
 * 배경을 그대로 칠하면 창 전체가 한 색으로 덮여 빈 화면과 구분되지 않는다.
 * 비율만 가진 SVG를 `contain`으로 얹으면 그림이 놓일 자리와 같은 영역만 남는다.
 */
const sheetMask = (ratio: number) =>
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${Math.round(ratio * 1000)} 1000'%3E%3Crect width='100%25' height='100%25'/%3E%3C/svg%3E")`;

const imageStyle = computed(() => {
  if (!props.ratio) return undefined;
  return {
    aspectRatio: `auto ${props.ratio}`,
    maskImage: waiting.value ? sheetMask(props.ratio) : undefined,
  };
});

const handleLoad = () => {
  clearTimers();
  painted.value = true;
  waiting.value = false;
};

const handleError = () => {
  clearTimers();
  // 실패하면 브라우저가 앞 장도 내려놓으므로 자리 크기를 다시 잡아야 한다
  painted.value = false;
  if (attempt.value >= props.retries) {
    waiting.value = false;
    return;
  }
  waiting.value = true;
  retryTimer = setTimeout(() => {
    attempt.value++;
  }, retryDelay(attempt.value));
};

onUnmounted(clearTimers);
</script>

<template>
  <!-- loading은 src보다 먼저 와야 한다. 뒤에 오면 이미 요청이 나간 뒤다 -->
  <img
    :loading="lazy ? 'lazy' : undefined"
    :src="resolvedSrc"
    :alt="alt"
    :class="[
      painted ? '' : placeholderClass,
      waiting ? 'page-image-waiting bg-foreground/20' : '',
    ]"
    :style="imageStyle"
    @load="handleLoad"
    @error="handleError"
  />
</template>

<style scoped>
/*
 * 다음 장을 받는 동안 브라우저는 앞 장을 계속 그린다. 요소 크기는 그대로 두고
 * 그림만 상자 밖으로 밀어내 배경(스켈레톤)이 보이게 한다.
 *
 * 스피너도 배경으로 그린다. 루트가 `<img>` 하나라 자식을 둘 수 없다. 배경
 * 이미지 안에서는 테마 색 변수를 읽지 못해 밝은 테마와 어두운 테마 양쪽에서
 * 보이는 중간 회색을 쓴다.
 */
.page-image-waiting {
  object-fit: none !important;
  object-position: -100000px 0 !important;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23909090' stroke-width='2.5'%3E%3Ccircle cx='12' cy='12' r='9' stroke-opacity='.3'/%3E%3Cpath d='M12 3a9 9 0 0 1 9 9' stroke-linecap='round'%3E%3CanimateTransform attributeName='transform' type='rotate' from='0 12 12' to='360 12 12' dur='.9s' repeatCount='indefinite'/%3E%3C/path%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: center;
  /* 미리보기 격자처럼 작은 자리에서는 상자에 맞춰 줄어든다 */
  background-size: min(3rem, 30%) auto;
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: contain;
}
</style>
