<script setup lang="ts">
import { ipcRenderer } from "@/api";
import { Button } from "@/components/ui/button";
import { useBookOwnership } from "@/composables/useBookOwnership";
import { useGalleryCard } from "@/composables/useGalleryCard";
import { useGalleryStatusStore } from "@/store/galleryStatusStore";
import { Icon } from "@iconify/vue";
import type { GalleryDto } from "@/../types/ipc";
import { computed, onMounted, reactive, ref, toRef } from "vue";

/** 바로보기 중인 갤러리의 다운로드 버튼. 뷰어 헤더에 놓인다 */
const props = defineProps<{ gallery: GalleryDto }>();

const statusStore = useGalleryStatusStore();
const { resolveBookId } = useBookOwnership(() => [props.gallery.id]);
const downloadPath = ref("");

onMounted(async () => {
  statusStore.start();
  const config = await ipcRenderer.invoke("get-config");
  downloadPath.value = (config.downloadPath as string) || "";
});

const { cardStatus, isDownloading, isDownloadCompleted, handleDownload } =
  useGalleryCard(
    reactive({
      gallery: toRef(props, "gallery"),
      downloadStatus: computed(
        () =>
          statusStore.downloadStatuses[props.gallery.id] ?? { status: "idle" },
      ),
      bookId: computed(() => resolveBookId(props.gallery.id)),
      downloadPath,
    }),
  );
</script>

<template>
  <span
    v-if="isDownloadCompleted"
    class="text-background flex h-8 items-center gap-1.5 px-2 text-sm"
  >
    <Icon icon="solar:check-circle-bold-duotone" class="size-5" />
    보유중
  </span>
  <Button
    v-else
    variant="ghost"
    class="text-background hover:bg-background/15 hover:text-background disabled:opacity-80"
    style="-webkit-app-region: no-drag"
    :disabled="isDownloading"
    @click="handleDownload"
  >
    <Icon icon="solar:download-bold-duotone" class="size-5" />
    {{ cardStatus.buttonLabel }}
  </Button>
</template>
