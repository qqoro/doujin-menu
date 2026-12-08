<script setup lang="ts">
import * as api from "@/api";
import PreviewDialogShell from "@/components/common/PreviewDialogShell.vue";
import { Button } from "@/components/ui/button";
import { useBookOwnership } from "@/composables/useBookOwnership";
import {
  useGalleryDetails,
  useRelatedGalleries,
} from "@/composables/useGalleryDetails";
import {
  buildBookMetaLine,
  buildCoverUrl,
  toBookDetailSource,
} from "@/lib/bookCard";
import { buildDetailRows, resolveCardStatus } from "@/lib/galleryCard";
import { toGalleryId } from "@/lib/galleryStatus";
import { toMediaUrl } from "@/lib/mediaUrl";
import { useGalleryStatusStore } from "@/store/galleryStatusStore";
import { Icon } from "@iconify/vue";
import { computed, ref, toRaw, watch } from "vue";
import { useRouter } from "vue-router";
import { toast } from "vue-sonner";
import type { Book, GalleryDto } from "../../../types/ipc";
import GalleryPreviewDialog from "./downloader/GalleryPreviewDialog.vue";
import GalleryRelatedList from "./downloader/parts/GalleryRelatedList.vue";
import BookInfoPanel from "./parts/BookInfoPanel.vue";
import LibraryBookExtras from "./parts/LibraryBookExtras.vue";

const props = withDefaults(
  defineProps<{
    open: boolean;
    book: Book | null;
    /**
     * 뷰어에 넘길 목록 조건. 뷰어의 이전/다음 책이 이 조건을 따른다.
     * 없으면 조건 없이 연다
     */
    viewerFilter?: object | null;
    /** 읽기 버튼을 보일지. 뷰어 안에서 열면 이미 읽는 중이라 숨긴다 */
    readable?: boolean;
  }>(),
  { viewerFilter: null, readable: true },
);

const emit = defineEmits<{
  "update:open": [value: boolean];
}>();

const router = useRouter();

const metaParts = computed(() =>
  props.book ? buildBookMetaLine(props.book, ["pages"]) : [],
);
const rows = computed(() =>
  props.book ? buildDetailRows(toBookDetailSource(props.book)) : [],
);

/** 로컬 책은 페이지 수만 알면 URL이 정해진다. 따로 조회하지 않는다 */
const urls = computed(() => {
  const book = props.book;
  if (!book) return [];
  return Array.from({ length: book.page_count ?? 0 }, (_, index) =>
    toMediaUrl(`doujin-menu://${book.id}/${index}`),
  );
});

/**
 * 연관 작품. 책에는 없고 히토미 갤러리에만 있는 정보라 hitomi_id로 갤러리를
 * 조회해서 얻는다. 히토미에서 지워진 책이 흔하므로 조회가 실패하면 조용히 숨긴다.
 */
const statusStore = useGalleryStatusStore();
const galleryId = computed(() => toGalleryId(props.book?.hitomi_id));
const galleryQuery = useGalleryDetails(galleryId, () => props.open);
const gallery = computed(() =>
  galleryId.value === null ? null : (galleryQuery.data.value ?? null),
);
const relatedIds = computed(() => gallery.value?.relatedIds ?? []);
const relatedQuery = useRelatedGalleries(gallery, () => props.open);

/** 연관 작품에서 고른 갤러리. 닫는 애니메이션 동안 내용이 남도록 닫아도 비우지 않는다 */
const selectedGallery = ref<GalleryDto | null>(null);
const isGalleryOpen = ref(false);
const galleryVisibleIds = ref<number[]>([]);
const downloadPath = ref("");

const ownershipIds = computed(() =>
  props.open
    ? [...new Set([...relatedIds.value, ...galleryVisibleIds.value])]
    : [],
);
const { resolveBookId } = useBookOwnership(ownershipIds);

const resolveStatus = (id: number) =>
  resolveCardStatus({
    bookId: resolveBookId(id),
    status: statusStore.downloadStatuses[id]?.status ?? "idle",
    progress: statusStore.downloadStatuses[id]?.progress,
  });

watch(
  () => [props.open, galleryId.value] as const,
  async ([open, id]) => {
    isGalleryOpen.value = false;
    if (!open || id === null) return;
    statusStore.start();
    const config = await api.ipcRenderer.invoke("get-config");
    downloadPath.value = (config.downloadPath as string) || "";
  },
  { immediate: true },
);

const openGallery = (target: GalleryDto) => {
  selectedGallery.value = target;
  isGalleryOpen.value = true;
};

const handleRead = (event: MouseEvent) => {
  const book = props.book;
  if (!book) return;
  if (book.is_offline) {
    toast.warning("라이브러리 폴더에 접근할 수 없습니다.", {
      description: "해당 폴더에 접근할 수 있는지 확인한 후 다시 스캔해 주세요.",
    });
    return;
  }

  const query = props.viewerFilter
    ? { filter: JSON.stringify(toRaw(props.viewerFilter)) }
    : undefined;
  // Ctrl/Cmd 클릭은 새 창으로 열고 이 창은 그대로 둔다
  if (event.ctrlKey || event.metaKey) {
    const search = query ? `?${new URLSearchParams(query).toString()}` : "";
    api.openNewWindow(`/viewer/${book.id}${search}`);
    return;
  }
  emit("update:open", false);
  router.push({ name: "Viewer", params: { id: book.id }, query });
};
</script>

<template>
  <PreviewDialogShell
    :open="open"
    :title="book?.title"
    :urls="urls"
    :has-target="!!book"
    empty-message="선택된 책이 없습니다."
    @update:open="emit('update:open', $event)"
  >
    <template #info>
      <BookInfoPanel
        v-if="book"
        :title="book.title"
        :meta-parts="metaParts"
        :rows="rows"
      >
        <template #cover>
          <!-- 세로 표지든 가로로 긴 이미지든 같은 자리를 차지하도록 2:3 프레임에 레터박스로 넣는다 -->
          <div class="bg-muted aspect-2/3 w-full">
            <img
              :src="buildCoverUrl(book.cover_path, 0)"
              alt="표지"
              class="h-full w-full object-contain"
            />
          </div>
        </template>
        <template #extras>
          <LibraryBookExtras :book="book" />
        </template>
        <template v-if="relatedIds.length > 0" #aside>
          <GalleryRelatedList
            :ids="relatedIds"
            :galleries="relatedQuery.data.value ?? []"
            :loading="relatedQuery.isPending.value"
            :failed="relatedQuery.isError.value"
            :resolve-status="resolveStatus"
            @select="openGallery"
          />
        </template>
        <template v-if="readable" #actions>
          <Button @click="handleRead">
            <Icon icon="solar:book-bold-duotone" class="h-4 w-4" />
            읽기
          </Button>
        </template>
      </BookInfoPanel>
    </template>

    <template #scroll-image="{ url, index, loaded }">
      <img
        v-if="loaded"
        :src="url"
        :alt="`Preview Image ${index + 1}`"
        class="max-h-full w-auto object-contain"
        loading="lazy"
      />
      <div v-else class="bg-muted flex h-full w-64 items-center justify-center">
        <p class="text-muted-foreground text-sm">로딩 중...</p>
      </div>
    </template>

    <template #grid-image="{ url, index, loaded }">
      <img
        v-if="loaded"
        :src="url"
        :alt="`Preview Image ${index + 1}`"
        class="aspect-[3/4] w-full object-cover transition-transform duration-200 hover:scale-105"
        loading="lazy"
      />
      <div
        v-else
        class="bg-muted flex aspect-[3/4] w-full items-center justify-center"
      >
        <p class="text-muted-foreground text-sm">로딩 중...</p>
      </div>
    </template>

    <template #large-image="{ url, index }">
      <img :src="url" :alt="`Page ${index + 1}`" />
    </template>
  </PreviewDialogShell>

  <!-- 연관 작품의 상세. 이 창 위에 겹쳐 뜨고, 닫으면 이 창으로 돌아온다 -->
  <GalleryPreviewDialog
    v-if="selectedGallery"
    :open="isGalleryOpen"
    :gallery="selectedGallery"
    :download-statuses="statusStore.downloadStatuses"
    :resolve-book-id="resolveBookId"
    :download-path="downloadPath"
    :origin-title="book?.title"
    @update:open="isGalleryOpen = $event"
    @visible-ids="galleryVisibleIds = $event"
    @open-book="emit('update:open', false)"
  />
</template>
