import { ipcRenderer } from "@/api";
import {
  BOOK_OWNERSHIP_KEY,
  syncStatusesFromQueue,
  type GalleryDownloadStatuses,
} from "@/lib/galleryStatus";
import { useDownloadQueueStore } from "@/store/downloadQueueStore";
import { useQueryClient } from "@tanstack/vue-query";
import { defineStore } from "pinia";
import { reactive, watch } from "vue";
import { toast } from "vue-sonner";
import type { IpcListener } from "../../types/ipc";

/**
 * 갤러리별 다운로드 상태와 삭제 보정값. 창마다 하나다.
 *
 * 다운로더 목록과 책 정보 창의 연관 작품이 같은 창에 함께 떠 있을 수 있어서,
 * 진행 이벤트를 화면마다 받으면 완료 토스트가 화면 수만큼 뜬다. 수신과 토스트를
 * 여기 한 곳에 둔다.
 */
export const useGalleryStatusStore = defineStore("galleryStatus", () => {
  const downloadQueueStore = useDownloadQueueStore();
  const queryClient = useQueryClient();

  const downloadStatuses = reactive<GalleryDownloadStatuses>({});

  /**
   * 배치 조회 결과보다 우선하는 보유 여부 보정값. 삭제 직후 재조회 응답이 오기
   * 전까지 "보유중" 배지가 잠깐 더 보이는 사이를 메운다.
   */
  const bookIdOverrides = reactive<Record<number, number | null>>({});

  /**
   * 보유 여부 재조회. 쓰는 화면마다, 또 상세보기에서 옮겨 다닐 때마다 키가 달라
   * 지금 키 하나만 다시 받으면 앞서 쓰던 키의 캐시가 남는다. 그 상태로 돌아가면
   * 방금 받은 책이 미보유로 보이므로 키 전체를 무효화한다.
   */
  const refetchOwnership = () =>
    queryClient.invalidateQueries({ queryKey: [BOOK_OWNERSHIP_KEY] });

  // start()가 아니라 여기서 건다. 컴포넌트의 훅 안에서 걸면 그 컴포넌트가
  // 사라질 때 감시도 함께 멈춘다
  watch(
    () => downloadQueueStore.queue,
    (queue) => syncStatusesFromQueue(downloadStatuses, queue),
    { deep: true, immediate: true },
  );

  const handleDownloadProgress: IpcListener<"download-progress"> = (
    _event,
    { galleryId, status, progress, error },
  ) => {
    downloadStatuses[galleryId] = { status, progress, error };
    if (status !== "completed") return;

    // 다시 받은 경우 예전 삭제 보정값이 남아 있으면 안 된다
    delete bookIdOverrides[galleryId];
    void refetchOwnership().finally(() => {
      if (downloadStatuses[galleryId]?.status === "completed") {
        delete downloadStatuses[galleryId];
      }
    });

    // 제목은 큐에서 찾는다. 화면 목록은 스크롤하거나 다시 검색하면 비어 있다
    const title = downloadQueueStore.queue.find(
      (item) => item.gallery_id === galleryId,
    )?.gallery_title;
    toast.success(
      title
        ? `${title}이(가) 다운로드되었습니다.`
        : "다운로드가 완료되었습니다.",
    );
  };

  let started = false;
  /** 진행 이벤트 수신을 시작한다. 창이 살아 있는 동안 유지하므로 정리는 없다 */
  const start = () => {
    if (started) return;
    started = true;
    downloadQueueStore.initialize();
    ipcRenderer.on("download-progress", handleDownloadProgress);
  };

  /** 책을 지운 직후 부른다. 재조회 응답 전에도 미보유로 보이게 한다 */
  const markDeleted = (galleryId: number) => {
    delete downloadStatuses[galleryId];
    bookIdOverrides[galleryId] = null;
    void refetchOwnership();
  };

  return {
    downloadStatuses,
    bookIdOverrides,
    start,
    markDeleted,
    refetchOwnership,
  };
});
