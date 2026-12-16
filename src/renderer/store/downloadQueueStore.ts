import * as api from "@/api";
import { ipcRenderer } from "@/api";
import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import type {
  DownloadQueueItem,
  EhLimits,
  EhWaitState,
  IpcChannels,
  IpcListener,
} from "../../types/ipc";

/** EX 다운로드 중 한도·GP를 다시 읽는 간격 */
const EH_LIMITS_POLL_MS = 5 * 60 * 1000;

export const useDownloadQueueStore = defineStore("downloadQueue", () => {
  // 상태
  const queue = ref<DownloadQueueItem[]>([]);
  const isLoading = ref(false);
  const error = ref<string | null>(null);

  // 계산된 속성
  const queueCount = computed(() => queue.value.length);
  const activeDownloads = computed(() =>
    queue.value.filter((item) => item.status === "downloading"),
  );
  const pendingDownloads = computed(() =>
    queue.value.filter((item) => item.status === "pending"),
  );
  const completedDownloads = computed(() =>
    queue.value.filter((item) => item.status === "completed"),
  );
  const failedDownloads = computed(() =>
    queue.value.filter((item) => item.status === "failed"),
  );
  const pausedDownloads = computed(() =>
    queue.value.filter((item) => item.status === "paused"),
  );

  // 다운로드 중이거나 대기 중인 항목 개수
  const activeQueueCount = computed(
    () => activeDownloads.value.length + pendingDownloads.value.length,
  );

  // 큐 불러오기
  const fetchQueue = async () => {
    try {
      isLoading.value = true;
      error.value = null;
      queue.value = await api.getDownloadQueue();
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      console.error("큐 불러오기 실패:", err);
    } finally {
      isLoading.value = false;
    }
  };

  // 큐에 추가. 받는 곳(hitomi/EX)은 `toQueueRequest`가 정한다
  const addToQueue = async (
    params: IpcChannels["add-to-download-queue"]["request"],
  ) => {
    try {
      const newItem = await api.addToDownloadQueue(params);
      // 완료 항목을 다시 받으면 같은 id의 행이 돌아온다
      queue.value = [
        ...queue.value.filter((item) => item.id !== newItem.id),
        newItem,
      ];
      return newItem;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("큐 추가 실패:", err);
      throw new Error(message, { cause: err });
    }
  };

  /**
   * 여러 건을 받은 순서대로 넣는다. 병렬로 돌리면 큐 순서가 목록 순서와 달라진다.
   * 한 건이 실패해도 나머지는 계속 넣는다.
   */
  const addManyToQueue = async (
    list: Parameters<typeof addToQueue>[0][],
  ): Promise<{ added: number; failed: number }> => {
    let added = 0;
    let failed = 0;
    for (const params of list) {
      try {
        await addToQueue(params);
        added += 1;
      } catch {
        failed += 1;
      }
    }
    return { added, failed };
  };

  // 큐에서 제거
  const removeFromQueue = async (queueId: number) => {
    try {
      await api.removeFromDownloadQueue(queueId);
      queue.value = queue.value.filter((item) => item.id !== queueId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("큐 제거 실패:", err);
      throw new Error(message, { cause: err });
    }
  };

  // 다운로드 일시정지
  const pauseDownload = async (queueId: number) => {
    try {
      await api.pauseDownload(queueId);
      const item = queue.value.find((i) => i.id === queueId);
      if (item) {
        item.status = "paused";
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("다운로드 일시정지 실패:", err);
      throw new Error(message, { cause: err });
    }
  };

  // 다운로드 재개
  const resumeDownload = async (queueId: number) => {
    try {
      await api.resumeDownload(queueId);
      const item = queue.value.find((i) => i.id === queueId);
      if (item) {
        item.status = "pending";
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("다운로드 재개 실패:", err);
      throw new Error(message, { cause: err });
    }
  };

  // 다운로드 재시도
  const retryDownload = async (queueId: number) => {
    try {
      await api.retryDownload(queueId);
      const item = queue.value.find((i) => i.id === queueId);
      if (item) {
        item.status = "pending";
        item.progress = 0;
        item.downloaded_files = 0;
        item.error_message = undefined;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("다운로드 재시도 실패:", err);
      throw new Error(message, { cause: err });
    }
  };

  // 완료된 다운로드 모두 제거
  const clearCompleted = async () => {
    try {
      await api.clearCompletedDownloads();
      queue.value = queue.value.filter((item) => item.status !== "completed");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("완료된 다운로드 제거 실패:", err);
      throw new Error(message, { cause: err });
    }
  };

  // e-hentai 쉬는 중 상태와 한도. 큐를 가진 이 스토어가 창마다 한 번만 받는다
  const ehWait = ref<EhWaitState>({ until: null, reason: null });
  const ehLimits = ref<EhLimits | null>(null);
  const isEhLimitsLoading = ref(false);

  const hasEhentaiItems = computed(() =>
    queue.value.some((item) => item.source === "ehentai"),
  );
  const isDownloadingEhentai = computed(() =>
    queue.value.some(
      (item) => item.source === "ehentai" && item.status === "downloading",
    ),
  );

  const refreshEhLimits = async () => {
    if (isEhLimitsLoading.value) return;
    isEhLimitsLoading.value = true;
    try {
      ehLimits.value = await api.getEhentaiLimits();
    } catch (err) {
      console.error("ExHentai 한도 조회 실패:", err);
    } finally {
      isEhLimitsLoading.value = false;
    }
  };

  const fetchEhWait = async () => {
    try {
      ehWait.value = await api.getEhentaiWait();
    } catch (err) {
      console.error("ExHentai 대기 상태 조회 실패:", err);
    }
  };

  const handleEhWaitChanged: IpcListener<"ehentai-wait-changed"> = (
    _event,
    state,
  ) => {
    ehWait.value = state;
    if (state.until !== null) void refreshEhLimits();
  };

  const resumeEhentaiNow = async () => {
    await api.resumeEhentaiNow();
    ehWait.value = { until: null, reason: null };
  };

  // EX 다운로드가 도는 동안에만 주기적으로 다시 읽는다. 그 밖의 백그라운드 조회는 없다
  let limitsTimer: ReturnType<typeof setInterval> | null = null;
  watch(isDownloadingEhentai, (active) => {
    if (limitsTimer) clearInterval(limitsTimer);
    limitsTimer = null;
    if (active) {
      limitsTimer = setInterval(
        () => void refreshEhLimits(),
        EH_LIMITS_POLL_MS,
      );
    }
  });

  // IPC 이벤트 핸들러
  const handleQueueUpdate = () => {
    fetchQueue();
  };

  /**
   * 쓰는 곳의 수. 헤더의 큐 팝오버와 갤러리 상태 스토어가 함께 쓰므로, 한쪽이
   * 정리할 때 리스너를 떼면 남은 쪽의 큐가 멈춘다. 마지막 사용자가 빠질 때만 뗀다.
   */
  let users = 0;
  const initialize = () => {
    users += 1;
    if (users > 1) return;

    // 큐 업데이트 이벤트 수신
    ipcRenderer.on("download-queue-updated", handleQueueUpdate);
    ipcRenderer.on("ehentai-wait-changed", handleEhWaitChanged);

    // 초기 큐 로드
    fetchQueue();
    void fetchEhWait();
  };

  // 정리
  const cleanup = () => {
    if (users === 0) return;
    users -= 1;
    if (users > 0) return;
    ipcRenderer.off("download-queue-updated", handleQueueUpdate);
    ipcRenderer.off("ehentai-wait-changed", handleEhWaitChanged);
  };

  return {
    // 상태
    queue,
    isLoading,
    error,

    // 계산된 속성
    queueCount,
    activeDownloads,
    pendingDownloads,
    completedDownloads,
    failedDownloads,
    pausedDownloads,
    activeQueueCount,
    ehWait,
    ehLimits,
    isEhLimitsLoading,
    hasEhentaiItems,

    // 액션
    fetchQueue,
    addToQueue,
    addManyToQueue,
    removeFromQueue,
    pauseDownload,
    resumeDownload,
    retryDownload,
    clearCompleted,
    refreshEhLimits,
    resumeEhentaiNow,
    initialize,
    cleanup,
  };
});
