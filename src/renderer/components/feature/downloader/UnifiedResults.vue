<script setup lang="ts">
import { Button } from "@/components/ui/button";
import { useBookOwnership } from "@/composables/useBookOwnership";
import { useGallerySelection } from "@/composables/useGallerySelection";
import {
  runWhenReady,
  useIndexScrollRestoration,
} from "@/composables/useScrollRestoration";
import { useUnifiedSearch } from "@/composables/useUnifiedSearch";
import { useZoomWheel } from "@/composables/useZoomWheel";
import { listRowEstimate } from "@/lib/cardLayout";
import {
  computeGridMetrics,
  GRID_GAP,
  GRID_PADDING,
  MIN_CARD_WIDTH,
} from "@/lib/downloaderVirtual";
import { resolveCardStatus } from "@/lib/galleryCard";
import type { SelectionEntry } from "@/lib/gallerySelection";
import { isExOnly, toQueueRequest } from "@/lib/unifiedSearch";
import {
  computeListCols,
  effectiveMinCardWidth,
  LIST_GAP,
  measuredRowHeight,
  MIN_LIST_CARD_WIDTH,
} from "@/lib/virtualList";
import { useDownloaderSessionStore } from "@/store/downloaderSessionStore";
import { useDownloadQueueStore } from "@/store/downloadQueueStore";
import { useGalleryStatusStore } from "@/store/galleryStatusStore";
import { useUiStore } from "@/store/uiStore";
import { Icon } from "@iconify/vue";
import { useVirtualizer } from "@tanstack/vue-virtual";
import type { GalleryDto } from "@/../types/ipc";
import { computed, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { toast } from "vue-sonner";
import GalleryRowCard from "./GalleryRowCard.vue";
import GallerySelectionBar from "./GallerySelectionBar.vue";
import GalleryThumbnailCard from "./GalleryThumbnailCard.vue";

const props = defineProps<{
  viewMode: "grid" | "list";
  downloadPath: string;
  /** 미리보기 대상으로 고른 갤러리 */
  selectedId: number | null;
  /** 결과가 없을 때 안내에 쓴다 */
  blacklistCount: number;
}>();

const emit = defineEmits<{
  "select-gallery": [gallery: GalleryDto];
  /** 미리보기를 연다. 고른 갤러리도 이것으로 바뀐다 */
  "preview-gallery": [gallery: GalleryDto];
  "request-delete": [gallery: GalleryDto];
  "toggle-term": [term: string];
}>();

const router = useRouter();
const uiStore = useUiStore();
const sessionStore = useDownloaderSessionStore();
const galleryStatusStore = useGalleryStatusStore();
const downloadStatuses = galleryStatusStore.downloadStatuses;
const downloadQueueStore = useDownloadQueueStore();
const { handleZoomWheel } = useZoomWheel();

const {
  hasCookie,
  isChecking,
  isSearched,
  items,
  isPending,
  isError,
  error,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
  refetch,
} = useUnifiedSearch();

const itemAt = (index: number): GalleryDto | undefined => items.value[index];

// 불러온 작품 전체를 한 번에 묻는다. 한 번의 IN 조회라 수백 건이어도 가볍다
const { resolveBookId } = useBookOwnership(
  computed(() => items.value.map((item) => item.id)),
);

/** 받을 수 있는 상태인지. 보유중이거나 큐에 있는 작품은 고를 수 없다 */
const isSelectable = (gallery: GalleryDto) =>
  resolveCardStatus({
    bookId: resolveBookId(gallery.id),
    status: downloadStatuses[gallery.id]?.status ?? "idle",
  }).kind === "idle";

/**
 * 불러온 목록 전체를 청크 하나로 본다. 무한 스크롤이라 화면 밖 항목도 이미
 * 메모리에 있어서 범위 선택 때 따로 받아 올 것이 없다.
 */
const SINGLE_CHUNK = Number.MAX_SAFE_INTEGER;

const {
  entries: selectedEntries,
  count: selectedCount,
  isSelecting,
  isSelected,
  isRangeLoading,
  click: clickSelection,
  remove: removeFromSelection,
  clear: clearSelection,
  ordered: orderedSelection,
} = useGallerySelection({
  chunkSize: SINGLE_CHUNK,
  loadChunks: async () => [{ chunkIndex: 0, galleries: items.value }],
  isSelectable,
  filterSelectable: async (entries: SelectionEntry[]) =>
    entries.filter((entry) => isSelectable(entry.gallery)),
});

// 고른 뒤에 받기 시작했거나 보유중으로 밝혀진 작품은 뺀다
watch(
  () =>
    [...selectedEntries.value.values()]
      .filter((entry) => !isSelectable(entry.gallery))
      .map((entry) => entry.gallery.id),
  (stale) => {
    if (stale.length > 0) removeFromSelection(stale);
  },
);

const isEnqueuing = ref(false);

const downloadSelected = async () => {
  if (isEnqueuing.value || selectedCount.value === 0) return;
  if (!props.downloadPath) {
    toast.error("다운로드 폴더를 먼저 지정해주세요.");
    return;
  }

  isEnqueuing.value = true;
  try {
    const { added, failed } = await downloadQueueStore.addManyToQueue(
      orderedSelection().map((gallery) =>
        toQueueRequest(gallery, props.downloadPath),
      ),
    );
    clearSelection();

    if (failed === 0) {
      toast.success(`${added}개를 다운로드 큐에 추가했습니다.`);
    } else if (added === 0) {
      toast.error(`${failed}개를 큐에 추가하지 못했습니다.`);
    } else {
      toast.warning(`${added}개를 큐에 추가했고 ${failed}개는 실패했습니다.`);
    }
  } finally {
    isEnqueuing.value = false;
  }
};

// 가상 스크롤. DOM 계층과 배치 상수는 hitomi 목록(Downloader.vue)과 같다:
//
//   .downloader-scroller   ← overflow-y:auto, zoom 없음
//     └ .vspace            ← 총 높이 스페이서. zoom 없음
//         └ .zoomed-grid   ← style="zoom: z". 카드만 이 안에
const scrollerRef = ref<HTMLElement | null>(null);
const scrollerWidth = ref(0);

const gridMetrics = computed(() =>
  computeGridMetrics(
    scrollerWidth.value,
    uiStore.thumbnailZoom,
    GRID_PADDING,
    GRID_GAP,
    effectiveMinCardWidth(
      scrollerWidth.value,
      uiStore.thumbnailZoom,
      GRID_PADDING,
      GRID_GAP,
      MIN_CARD_WIDTH,
    ),
  ),
);

const listCols = computed(() =>
  computeListCols(
    scrollerWidth.value,
    uiStore.thumbnailZoom,
    GRID_PADDING,
    LIST_GAP,
    MIN_LIST_CARD_WIDTH,
  ),
);

const activeCols = computed(() =>
  props.viewMode === "grid" ? gridMetrics.value.cols : listCols.value,
);

const rowCount = computed(() =>
  Math.ceil(items.value.length / Math.max(1, activeCols.value)),
);

const gridVirtualizer = useVirtualizer(
  computed(() => ({
    count: props.viewMode === "grid" ? rowCount.value : 0,
    getScrollElement: () => scrollerRef.value,
    estimateSize: () => gridMetrics.value.rowHActual,
    overscan: 2,
  })),
);

const listVirtualizer = useVirtualizer(
  computed(() => ({
    count: props.viewMode === "list" ? rowCount.value : 0,
    getScrollElement: () => scrollerRef.value,
    estimateSize: () => listRowEstimate(uiStore.thumbnailZoom),
    // 높이 0을 캐시하면 스크롤이 맨 위에서 튄다 (`measuredRowHeight` 참고)
    measureElement: (el, entry) =>
      measuredRowHeight(el, entry, listRowEstimate(uiStore.thumbnailZoom)),
    overscan: 3,
  })),
);

/** 지금 쓰는 virtualizer. computed로 만들면 안 된다 (Downloader.vue 같은 함수 참고) */
const getActiveVirtualizer = () =>
  props.viewMode === "grid" ? gridVirtualizer.value : listVirtualizer.value;

const totalSize = computed(() => getActiveVirtualizer()?.getTotalSize() ?? 0);

/** 보던 첫 항목을 열 수가 바뀐 뒤에도 그대로 보이게 한다 */
const keepFirstItem = (prevCols: number) => {
  const virtualizer = getActiveVirtualizer();
  if (!virtualizer) return;
  const firstItem =
    (virtualizer.range?.startIndex ?? 0) * Math.max(1, prevCols);
  virtualizer.measure();
  if (firstItem <= 0) return;
  const rowIndex = Math.floor(firstItem / Math.max(1, activeCols.value));
  requestAnimationFrame(() =>
    virtualizer.scrollToIndex(rowIndex, { align: "start" }),
  );
};

// estimateSize는 memo 의존성에 없어 값만 바뀌어서는 반영되지 않는다
watch(
  () => ({
    cols: gridMetrics.value.cols,
    rowH: gridMetrics.value.rowHActual,
  }),
  (_next, prev) => {
    if (props.viewMode === "grid") keepFirstItem(prev?.cols ?? 1);
  },
);

watch(listCols, (_next, prevCols) => {
  if (props.viewMode === "list") keepFirstItem(prevCols ?? 1);
});

// 페이지가 덧붙을 때는 측정값을 버리지 않는다. 버리면 위쪽 행 높이가 추정치로
// 돌아가 보고 있던 자리가 튄다. 줌이 바뀌거나 검색이 바뀔 때만 버린다
watch([() => uiStore.thumbnailZoom, () => sessionStore.unifiedSearch.key], () =>
  listVirtualizer.value?.measure(),
);

let resizeObserver: ResizeObserver | null = null;

/** 폭 0은 keep-alive로 떼어진 상태라 버린다 (Downloader.vue의 observeScroller 참고) */
watch(
  scrollerRef,
  (element) => {
    resizeObserver?.disconnect();
    if (!element) return;
    const readWidth = () => {
      if (element.clientWidth > 0) scrollerWidth.value = element.clientWidth;
    };
    readWidth();
    resizeObserver = new ResizeObserver(readWidth);
    resizeObserver.observe(element);
  },
  { immediate: true },
);

onUnmounted(() => resizeObserver?.disconnect());

// 무한 스크롤. overscan까지 그려진 마지막 행이 끝에서 이만큼 안쪽이면 다음 페이지를 받는다
const LOAD_AHEAD_ROWS = 2;

const lastRenderedRow = () => {
  const rows = getActiveVirtualizer()?.getVirtualItems() ?? [];
  return rows.length > 0 ? rows[rows.length - 1].index : -1;
};

// 화면이 결과보다 길면 스크롤 없이도 계속 받아야 해서 행 수와 받는 중 여부도 본다
watch(
  [
    lastRenderedRow,
    rowCount,
    () => isFetchingNextPage.value,
    () => hasNextPage.value,
  ],
  () => {
    if (
      !hasNextPage.value ||
      isFetchingNextPage.value ||
      isFetchNextPageError.value ||
      rowCount.value === 0
    ) {
      return;
    }
    if (lastRenderedRow() >= rowCount.value - 1 - LOAD_AHEAD_ROWS) {
      void fetchNextPage();
    }
  },
  { flush: "post" },
);

// 새 검색이면 앞 목록의 선택과 스크롤 위치는 의미가 없다
watch(
  () => sessionStore.unifiedSearch.key,
  () => {
    clearSelection();
    if (scrollerRef.value) scrollerRef.value.scrollTop = 0;
  },
);

useIndexScrollRestoration({
  key: "unified",
  capture: () => {
    const range = getActiveVirtualizer()?.range;
    if (!range) return null;
    return { page: 0, index: range.startIndex * activeCols.value };
  },
  ready: () =>
    Boolean(getActiveVirtualizer()) &&
    items.value.length > 0 &&
    scrollerWidth.value > 0,
  restore: (saved) => {
    const rowIndex = Math.floor(saved.index / Math.max(1, activeCols.value));
    getActiveVirtualizer()?.scrollToIndex(rowIndex, { align: "start" });
  },
});

const goToSettings = () => {
  router.push({ path: "/settings", query: { tab: "downloader" } });
};

const handleToggleSelect = (
  gallery: GalleryDto,
  index: number,
  range: boolean,
) => {
  void clickSelection({ index, gallery }, range);
};

/** 검색 기록에 남길 위치. 첫 보이는 항목 번호다 */
const capturePosition = (): number | null => {
  const range = getActiveVirtualizer()?.range;
  return range ? range.startIndex * activeCols.value : null;
};

/** 무한 스크롤이라 돌아갈 자리가 아직 안 받은 페이지에 있을 수 있다. 너무 깊으면 거기서 멈춘다 */
const MAX_RESTORE_PAGES = 20;
let cancelRestore: (() => void) | null = null;

/** 검색 기록으로 돌아왔을 때 보던 위치로 간다. 모자란 페이지는 더 받는다 */
const restorePosition = (index: number) => {
  cancelRestore?.();
  let requested = 0;
  cancelRestore = runWhenReady(
    () => {
      if (!getActiveVirtualizer() || scrollerWidth.value === 0) return false;
      if (isPending.value) return false;
      if (
        items.value.length > index ||
        !hasNextPage.value ||
        isFetchNextPageError.value ||
        requested >= MAX_RESTORE_PAGES
      ) {
        return !isFetchingNextPage.value;
      }
      if (!isFetchingNextPage.value) {
        requested++;
        void fetchNextPage();
      }
      return false;
    },
    () => {
      const target = Math.min(index, items.value.length - 1);
      if (target <= 0) return;
      const rowIndex = Math.floor(target / Math.max(1, activeCols.value));
      getActiveVirtualizer()?.scrollToIndex(rowIndex, { align: "start" });
    },
    { timeoutMs: 60_000 },
  );
};

onUnmounted(() => cancelRestore?.());

defineExpose({ isSelecting, clearSelection, capturePosition, restorePosition });
</script>

<template>
  <!-- scrollbar-gutter: Downloader.vue의 hitomi 목록과 같은 이유로 둔다 -->
  <div
    ref="scrollerRef"
    data-testid="unified-results"
    class="downloader-scroller relative min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto rounded-lg border p-2"
  >
    <!-- 쿠키 없음 -->
    <div
      v-if="!hasCookie && !isChecking"
      class="text-muted-foreground flex h-full flex-col items-center justify-center gap-3 text-center"
    >
      <Icon icon="solar:key-bold-duotone" class="h-10 w-10 opacity-40" />
      <p>ExHentai 쿠키가 없어 ExHentai 검색을 쓸 수 없습니다.</p>
      <Button variant="outline" size="sm" @click="goToSettings">
        <Icon icon="solar:settings-bold-duotone" class="h-4 w-4" />
        설정으로 이동
      </Button>
    </div>

    <!-- 검색 전 -->
    <div
      v-else-if="!isSearched"
      class="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-center"
    >
      <Icon icon="solar:magnifer-bold-duotone" class="h-10 w-10 opacity-40" />
      <p>검색어를 입력하고 검색을 눌러주세요.</p>
      <p class="text-xs">
        hitomi와 ExHentai의 결과를 합쳐 최신순으로 보여줍니다.
      </p>
    </div>

    <!-- 첫 페이지 오류 -->
    <div
      v-else-if="isError && items.length === 0"
      class="text-destructive flex h-full flex-col items-center justify-center gap-2"
    >
      <Icon icon="solar:danger-triangle-bold-duotone" class="h-8 w-8" />
      <p>검색에 실패했습니다: {{ error?.message }}</p>
      <Button variant="outline" size="sm" @click="refetch()">다시 시도</Button>
    </div>

    <!-- 첫 페이지 로딩 -->
    <div v-else-if="isPending || isChecking">
      <div
        v-if="viewMode === 'grid'"
        class="grid gap-4"
        :style="{
          zoom: uiStore.thumbnailZoom,
          gridTemplateColumns: `repeat(${gridMetrics.cols}, minmax(0, 1fr))`,
        }"
      >
        <div
          v-for="n in 12"
          :key="n"
          class="bg-muted aspect-3/4 animate-pulse rounded-lg"
        ></div>
      </div>
      <div v-else class="flex flex-col gap-2">
        <div
          v-for="n in 6"
          :key="n"
          class="bg-muted h-64 animate-pulse rounded-lg"
        ></div>
      </div>
    </div>

    <template v-else-if="items.length > 0">
      <!-- .vspace는 zoom 바깥, 카드만 .zoomed-grid 안 -->
      <div class="vspace relative w-full" :style="{ height: `${totalSize}px` }">
        <div
          v-if="viewMode === 'grid'"
          class="zoomed-grid absolute inset-x-0 top-0"
          :style="{ zoom: uiStore.thumbnailZoom }"
          @wheel="handleZoomWheel"
        >
          <div
            v-for="row in gridVirtualizer?.getVirtualItems() ?? []"
            :key="row.index"
            class="absolute inset-x-0 grid"
            :style="{
              transform: `translateY(${row.start / uiStore.thumbnailZoom}px)`,
              gridTemplateColumns: `repeat(${gridMetrics.cols}, minmax(0, 1fr))`,
              gap: `${GRID_GAP}px`,
            }"
          >
            <template
              v-for="col in gridMetrics.cols"
              :key="`${row.index}-${col}`"
            >
              <GalleryThumbnailCard
                v-if="itemAt(row.index * gridMetrics.cols + col - 1)"
                :gallery="itemAt(row.index * gridMetrics.cols + col - 1)!"
                :download-status="
                  downloadStatuses[
                    itemAt(row.index * gridMetrics.cols + col - 1)!.id
                  ]
                "
                :book-id="
                  resolveBookId(
                    itemAt(row.index * gridMetrics.cols + col - 1)!.id,
                  )
                "
                :download-path="downloadPath"
                :selected="
                  selectedId ===
                  itemAt(row.index * gridMetrics.cols + col - 1)!.id
                "
                :checked="
                  isSelected(itemAt(row.index * gridMetrics.cols + col - 1)!.id)
                "
                :selectable="
                  isSelectable(itemAt(row.index * gridMetrics.cols + col - 1)!)
                "
                :selecting="isSelecting"
                :source-badge="
                  isExOnly(itemAt(row.index * gridMetrics.cols + col - 1)!)
                "
                @toggle-select="
                  (gallery, range) =>
                    handleToggleSelect(
                      gallery,
                      row.index * gridMetrics.cols + col - 1,
                      range,
                    )
                "
                @select-gallery="emit('select-gallery', $event)"
                @toggle-term="emit('toggle-term', $event)"
                @preview-gallery="emit('preview-gallery', $event)"
                @request-delete="emit('request-delete', $event)"
              />
            </template>
          </div>
        </div>

        <!-- 리스트: 행 단위 가상화 + 동적 측정 (CSS zoom 없음) -->
        <div v-else class="absolute inset-x-0 top-0" @wheel="handleZoomWheel">
          <div
            v-for="virtualRow in listVirtualizer?.getVirtualItems() ?? []"
            :key="virtualRow.index"
            :ref="(el) => listVirtualizer?.measureElement(el as Element)"
            :data-index="virtualRow.index"
            class="absolute inset-x-0 grid pb-2"
            :style="{
              transform: `translateY(${virtualRow.start}px)`,
              gridTemplateColumns: `repeat(${listCols}, minmax(0, 1fr))`,
              gap: `${LIST_GAP}px`,
            }"
          >
            <template
              v-for="col in listCols"
              :key="`${virtualRow.index}-${col}`"
            >
              <GalleryRowCard
                v-if="itemAt(virtualRow.index * listCols + col - 1)"
                :gallery="itemAt(virtualRow.index * listCols + col - 1)!"
                :download-status="
                  downloadStatuses[
                    itemAt(virtualRow.index * listCols + col - 1)!.id
                  ]
                "
                :book-id="
                  resolveBookId(
                    itemAt(virtualRow.index * listCols + col - 1)!.id,
                  )
                "
                :download-path="downloadPath"
                :selected="
                  selectedId ===
                  itemAt(virtualRow.index * listCols + col - 1)!.id
                "
                :checked="
                  isSelected(itemAt(virtualRow.index * listCols + col - 1)!.id)
                "
                :selectable="
                  isSelectable(itemAt(virtualRow.index * listCols + col - 1)!)
                "
                :selecting="isSelecting"
                :source-badge="
                  isExOnly(itemAt(virtualRow.index * listCols + col - 1)!)
                "
                @toggle-select="
                  (gallery, range) =>
                    handleToggleSelect(
                      gallery,
                      virtualRow.index * listCols + col - 1,
                      range,
                    )
                "
                @select-gallery="emit('select-gallery', $event)"
                @toggle-term="emit('toggle-term', $event)"
                @preview-gallery="emit('preview-gallery', $event)"
                @request-delete="emit('request-delete', $event)"
              />
            </template>
          </div>
        </div>
      </div>

      <div
        v-if="isFetchingNextPage || isFetchNextPageError"
        data-testid="unified-load-more"
        class="text-muted-foreground flex items-center justify-center gap-2 py-4 text-sm"
      >
        <template v-if="isFetchNextPageError">
          <span class="text-destructive">
            다음 결과를 불러오지 못했습니다: {{ error?.message }}
          </span>
          <Button variant="outline" size="sm" @click="fetchNextPage()">
            다시 시도
          </Button>
        </template>
        <template v-else>
          <Icon icon="svg-spinners:ring-resize" class="h-4 w-4" />
          다음 결과를 불러오는 중…
        </template>
      </div>
    </template>

    <!-- 결과 0건 -->
    <div
      v-else
      class="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-center"
    >
      <Icon
        icon="solar:file-remove-bold-duotone"
        class="h-10 w-10 opacity-40"
      />
      <p>검색 결과가 없습니다.</p>
      <p v-if="blacklistCount > 0" class="text-xs">
        차단 태그 {{ blacklistCount }}개가 적용 중입니다.
      </p>
    </div>

    <GallerySelectionBar
      v-if="isSelecting"
      :count="selectedCount"
      :loading="isRangeLoading"
      :busy="isEnqueuing"
      @clear="clearSelection"
      @download="downloadSelected"
    />
  </div>
</template>
