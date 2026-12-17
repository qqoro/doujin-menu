<script setup lang="ts">
import PageImage from "@/components/common/PageImage.vue";
import PageLightbox from "@/components/common/PageLightbox.vue";
import UpgradingImage from "@/components/common/UpgradingImage.vue";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usePreviewViewMode } from "@/composables/usePreviewViewMode";
import { useWindowEvent } from "@/composables/useWindowEvent";
import { enterDialog, isTopDialog, leaveDialog } from "@/lib/dialogStack";
import { Icon } from "@iconify/vue";
import { computed, nextTick, onUnmounted, ref, watch } from "vue";

/**
 * 미리보기 다이얼로그의 공통 골격.
 *
 * 라이브러리 책과 다운로더 갤러리는 페이지 주소만 다르고 나머지는 같다.
 * 다이얼로그 틀, 뷰 모드 전환, 지연 로딩, 가로 스크롤, 크게 보기, 페이지
 * 이미지까지 여기가 맡고 정보 패널만 슬롯으로 받는다.
 */
/** 크기를 모르는 페이지의 자리 비율(가로/세로) */
const PLACEHOLDER_RATIO = 2 / 3;

const props = withDefaults(
  defineProps<{
    open: boolean;
    /** 화면에는 안 보이고 스크린리더용 제목으로만 쓴다. 보이는 제목은 정보 패널이 그린다 */
    title?: string;
    /** 표시할 이미지 URL 목록. 비동기로 채워도 된다 */
    urls: string[];
    isLoading?: boolean;
    error?: string | null;
    /** 대상이 선택되어 있는지. false면 안내 문구만 그린다 */
    hasTarget?: boolean;
    emptyMessage?: string;
    /** 대상은 있는데 보여 줄 페이지가 없을 때의 문구 */
    noPagesMessage?: string;
    /** 가로 스크롤 휠 배속 */
    scrollSpeed?: number;
    /** 페이지를 못 받았을 때 다시 받는 횟수. 원격 페이지에만 준다 */
    imageRetries?: number;
    /**
     * 크게 보기에서 쓸 큰 이미지. urls가 썸네일일 때만 준다. 썸네일을 늘려
     * 먼저 보여 주고 큰 이미지가 오면 바꾼다
     */
    lightboxUrls?: string[];
  }>(),
  {
    imageRetries: 0,
    title: "",
    isLoading: false,
    error: null,
    hasTarget: true,
    emptyMessage: "선택된 항목이 없습니다.",
    noPagesMessage: "미리보기 이미지가 없습니다.",
    scrollSpeed: 1,
  },
);

const emit = defineEmits<{
  "update:open": [value: boolean];
  /** 크게 보기가 닫혀 있을 때의 Esc. preventDefault하면 다이얼로그가 닫히지 않는다 */
  escape: [event: KeyboardEvent];
}>();

const { viewMode, setViewMode } = usePreviewViewMode();

const dialogOpen = computed({
  get: () => props.open,
  set: (value) => emit("update:open", value),
});

const dialogId = Symbol("preview-dialog");

/** 크게 보고 있는 페이지. null이면 닫힘 */
const lightboxIndex = ref<number | null>(null);

// 크게 보기 중의 Esc는 크게 보기만 닫는다
const handleEscape = (event: KeyboardEvent) => {
  if (lightboxIndex.value === null) {
    emit("escape", event);
    return;
  }
  event.preventDefault();
  lightboxIndex.value = null;
};

/**
 * 마우스 뒤로가기 버튼은 Esc와 똑같이 한 단계 물러난다.
 * 기본 동작을 막지 않으면 모달 뒤의 화면이 라우터 기록을 따라 이전 페이지로 넘어간다.
 */
const handleMouseBack = (event: MouseEvent) => {
  // 겹쳐 떠 있으면 맨 위 창만 물러난다. 아래 창까지 반응하면 한 번에 둘 다 닫힌다
  if (!props.open || !isTopDialog(dialogId) || event.button !== 3) return;
  event.preventDefault();
  if (event.type !== "mouseup") return;

  if (lightboxIndex.value !== null) {
    lightboxIndex.value = null;
    return;
  }
  const escape = new KeyboardEvent("keydown", {
    key: "Escape",
    cancelable: true,
  });
  emit("escape", escape);
  if (!escape.defaultPrevented) dialogOpen.value = false;
};

useWindowEvent("mousedown", handleMouseBack);
useWindowEvent("mouseup", handleMouseBack);

// 세로 휠을 가로 이동으로 바꾼다
const handleWheelScroll = (event: WheelEvent) => {
  const container = event.currentTarget as HTMLElement;
  event.preventDefault();
  container.scrollLeft += (event.deltaY + event.deltaX) * props.scrollSpeed;
};

const scrollContainer = ref<HTMLElement | null>(null);
/** 그리드 모드에서 정보 패널과 그리드를 함께 스크롤하는 영역 */
const bodyContainer = ref<HTMLElement | null>(null);
const imageRefs = ref<HTMLElement[]>([]);
const loadedImages = ref<Set<number>>(new Set());
let observer: IntersectionObserver | null = null;

const disconnectObserver = () => {
  observer?.disconnect();
  observer = null;
};

/**
 * 화면에 들어온 칸만 로드하도록 감시를 건다.
 *
 * root를 전역 셀렉터가 아니라 템플릿 ref로 잡는다. 셀렉터로 찾으면 미리보기
 * 다이얼로그가 둘 이상 마운트됐을 때 남의 컨테이너를 root로 물어 엉뚱한 칸이
 * 로드된다.
 *
 * root는 실제로 스크롤되는 요소여야 한다. 스크롤되지 않는 그리드 자체를 root로
 * 잡으면 모든 칸이 root 안에 들어 있어 열자마자 전 페이지를 받는다.
 * rootMargin으로 보이는 범위의 절반만큼 앞뒤를 미리 받는다.
 */
const initObserver = () => {
  disconnectObserver();
  const isScroll = viewMode.value === "scroll";

  observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const index = Number(entry.target.getAttribute("data-index") ?? -1);
        if (index >= 0) loadedImages.value.add(index);
      });
    },
    {
      root: isScroll ? scrollContainer.value : bodyContainer.value,
      rootMargin: isScroll ? "0px 50%" : "50% 0px",
      threshold: 0,
    },
  );

  imageRefs.value.forEach((element) => element && observer?.observe(element));
};

watch(
  () => props.open,
  (open) => {
    lightboxIndex.value = null;
    if (open) {
      enterDialog(dialogId);
      loadedImages.value.clear();
      nextTick(initObserver);
    } else {
      leaveDialog(dialogId);
      disconnectObserver();
    }
  },
  { immediate: true },
);

// URL이 뒤늦게 도착하는 쪽(갤러리)은 여기서 감시를 다시 건다
watch(
  () => props.urls,
  () => {
    lightboxIndex.value = null;
    loadedImages.value.clear();
    if (props.open) nextTick(initObserver);
  },
);

watch(viewMode, () => {
  if (props.open && props.urls.length > 0) nextTick(initObserver);
});

onUnmounted(() => {
  leaveDialog(dialogId);
  disconnectObserver();
});
</script>

<template>
  <Dialog v-model:open="dialogOpen">
    <DialogContent
      class="flex h-[90vh] flex-col sm:max-w-[90vw]"
      :aria-describedby="undefined"
      @close-auto-focus.prevent
      @escape-key-down="handleEscape"
    >
      <DialogTitle class="sr-only">{{ title || "책 정보" }}</DialogTitle>

      <!-- 가로 보기는 높이를 꽉 채워야 해서 위쪽을 고정하고, 그리드는 전체가 함께 스크롤된다 -->
      <div
        v-if="hasTarget"
        ref="bodyContainer"
        class="flex min-h-0 flex-1 flex-col"
        :class="viewMode === 'grid' ? 'overflow-y-auto' : 'overflow-hidden'"
      >
        <slot name="info" />

        <div class="mb-2 flex items-center gap-2">
          <slot name="toolbar" />
          <ToggleGroup
            class="ml-auto"
            type="single"
            :model-value="viewMode"
            variant="outline"
            size="sm"
            @update:model-value="setViewMode"
          >
            <ToggleGroupItem value="scroll">
              <Icon icon="solar:gallery-wide-bold-duotone" class="h-4 w-4" />
            </ToggleGroupItem>
            <ToggleGroupItem value="grid">
              <Icon icon="solar:widget-5-bold-duotone" class="h-4 w-4" />
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div
          class="flex-1"
          :class="viewMode === 'grid' ? '' : 'min-h-0 overflow-y-auto'"
        >
          <div v-if="isLoading" class="flex h-full items-center justify-center">
            <p class="text-muted-foreground">미리보기 이미지 불러오는 중...</p>
          </div>
          <div
            v-else-if="error"
            class="text-destructive flex h-full items-center justify-center"
          >
            <p>{{ error }}</p>
          </div>

          <!-- 가로 스크롤 뷰. 이미지를 누르면 크게 보기가 열린다 -->
          <div
            v-else-if="urls.length > 0 && viewMode === 'scroll'"
            ref="scrollContainer"
            class="flex h-full space-x-4 overflow-x-auto rounded-md border p-2"
            @wheel="handleWheelScroll"
          >
            <div
              v-for="(url, index) in urls"
              :key="index"
              ref="imageRefs"
              :data-index="index"
              class="flex h-full max-w-full flex-shrink-0 cursor-zoom-in items-center justify-center [&_img]:max-w-full"
              @click="lightboxIndex = index"
            >
              <PageImage
                v-if="loadedImages.has(index)"
                :src="url"
                :alt="`Preview Image ${index + 1}`"
                class="max-h-full w-auto object-contain"
                placeholder-class="h-full"
                :ratio="PLACEHOLDER_RATIO"
                :retries="imageRetries"
              />
              <div
                v-else
                class="bg-muted flex h-full w-64 items-center justify-center"
              >
                <p class="text-muted-foreground text-sm">로딩 중...</p>
              </div>
            </div>
          </div>

          <!-- 그리드 뷰 -->
          <div
            v-else-if="urls.length > 0 && viewMode === 'grid'"
            class="grid grid-cols-3 gap-2 rounded-md border p-2 sm:grid-cols-5"
          >
            <div
              v-for="(url, index) in urls"
              :key="'grid-' + index"
              ref="imageRefs"
              :data-index="index"
              class="cursor-zoom-in overflow-hidden rounded"
              @click="lightboxIndex = index"
            >
              <PageImage
                v-if="loadedImages.has(index)"
                :src="url"
                :alt="`Preview Image ${index + 1}`"
                class="aspect-[3/4] w-full object-cover transition-transform duration-200 hover:scale-105"
                :retries="imageRetries"
              />
              <div
                v-else
                class="bg-muted flex aspect-[3/4] w-full items-center justify-center"
              >
                <p class="text-muted-foreground text-sm">로딩 중...</p>
              </div>
            </div>
          </div>

          <div
            v-else
            class="text-muted-foreground flex h-full items-center justify-center"
          >
            <p>{{ noPagesMessage }}</p>
          </div>
        </div>
      </div>

      <div v-else class="text-muted-foreground text-center">
        {{ emptyMessage }}
      </div>

      <PageLightbox
        v-if="lightboxIndex !== null && urls.length > 0"
        v-model:index="lightboxIndex"
        :urls="urls"
        @close="lightboxIndex = null"
      >
        <template #default="{ url, index }">
          <UpgradingImage
            v-if="lightboxUrls?.[index]"
            :thumb="url"
            :full="lightboxUrls[index]"
            :alt="`Page ${index + 1}`"
          />
          <PageImage
            v-else
            :src="url"
            :alt="`Page ${index + 1}`"
            placeholder-class="h-full"
            :ratio="PLACEHOLDER_RATIO"
            :retries="imageRetries"
          />
        </template>
      </PageLightbox>
    </DialogContent>
  </Dialog>
</template>
