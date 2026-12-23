import { ipcRenderer, WEB_RECONNECTED_EVENT } from "@/api";
import { log } from "@/lib/log";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { toast } from "vue-sonner";
import type {
  IpcListener,
  JobFinishedEvent,
  JobKind,
  JobStatus,
  ScanJobResult,
} from "../../types/ipc";

// 스캔 완료 표시가 자동으로 닫히기까지의 시간. 남은 시간 진행바도 같은 값을 쓴다.
export const AUTO_DISMISS_DELAY = 5000;

type LastFinished = {
  [K in JobKind]: Extract<JobFinishedEvent, { kind: K }> | null;
};

/**
 * 메인이 들고 있는 백그라운드 작업 상태의 사본.
 *
 * 초기화는 Layout에서 한 번만 한다. 완료 토스트도 여기서만 띄우므로, 화면마다
 * 리스너를 걸면 같은 토스트가 화면 수만큼 뜬다. 뷰어 창은 Layout이 없어 뜨지 않는다.
 */
export const useJobStore = defineStore("job", () => {
  const status = ref<JobStatus>({
    scan: null,
    infoGeneration: null,
    coverHash: null,
  });
  // 종류별 마지막 완료 알림. 화면이 watch해서 자기 목록을 다시 읽는다
  const lastFinished = ref<LastFinished>({
    scan: null,
    infoGeneration: null,
    coverHash: null,
  });
  // 메인은 끝나는 즉시 상태를 비우므로 완료 요약은 여기서 잠깐 들고 있는다
  const scanSummary = ref<ScanJobResult | null>(null);
  // 완료될 때마다 증가. 진행바 애니메이션을 다시 시작시키는 key로 쓰인다.
  const completionId = ref(0);

  const isScanning = computed(() => status.value.scan !== null);

  let autoDismissTimer: ReturnType<typeof setTimeout> | null = null;
  const dismissScanSummary = () => {
    if (autoDismissTimer !== null) clearTimeout(autoDismissTimer);
    autoDismissTimer = null;
    scanSummary.value = null;
  };

  // 스냅샷 요청이 떠 있는 동안 이벤트가 먼저 오면 그쪽이 더 새 값이다
  let eventsSeen = 0;
  const handleStatusChanged: IpcListener<"job-status-changed"> = (
    _event,
    next,
  ) => {
    eventsSeen++;
    status.value = next;
    if (next.scan) dismissScanSummary();
  };

  const refreshStatus = async () => {
    const seenBefore = eventsSeen;
    try {
      const snapshot = await ipcRenderer.invoke("get-job-status");
      if (eventsSeen === seenBefore) status.value = snapshot;
    } catch (error) {
      log.error("작업 상태 불러오기 실패:", error);
    }
  };

  const showScanResult = (result: ScanJobResult) => {
    scanSummary.value = result;
    completionId.value += 1;
    if (autoDismissTimer !== null) clearTimeout(autoDismissTimer);
    autoDismissTimer = setTimeout(dismissScanSummary, AUTO_DISMISS_DELAY);

    if (result.offlineFolders.length > 0) {
      toast.warning("접근할 수 없는 라이브러리 폴더가 있습니다.", {
        description: result.offlineFolders
          .map((folder) => `${folder.path} (${folder.offlineCount}권 오프라인)`)
          .join(", "),
      });
    }
    if (result.failedFolders.length > 0) {
      toast.error("라이브러리 스캔에 실패한 폴더가 있습니다.", {
        description: result.failedFolders.join(", "),
      });
    }
  };

  const FAILURE_TITLES: Record<JobKind, string> = {
    scan: "라이브러리 스캔에 실패했습니다.",
    infoGeneration: "info.txt 생성에 실패했습니다.",
    coverHash: "표지 해시 생성에 실패했습니다.",
  };

  const handleFinished: IpcListener<"job-finished"> = (_event, finished) => {
    lastFinished.value = { ...lastFinished.value, [finished.kind]: finished };

    if (!finished.ok) {
      toast.error(FAILURE_TITLES[finished.kind], {
        description: finished.error,
      });
      return;
    }
    if (finished.kind === "scan") {
      showScanResult(finished.result);
    } else if (finished.kind === "infoGeneration") {
      const {
        createdCount,
        pendingCount,
        notFoundCount,
        skippedCount,
        errorCount,
      } = finished.result;
      const counts = [
        `${createdCount}개 생성`,
        ...(pendingCount > 0 ? [`${pendingCount}개 확인 필요`] : []),
        ...(notFoundCount > 0 ? [`${notFoundCount}개 못 찾음`] : []),
        ...(skippedCount > 0 ? [`${skippedCount}개 건너뜀`] : []),
        ...(errorCount > 0 ? [`${errorCount}개 오류`] : []),
      ];
      toast.success("info.txt 파일 생성이 완료되었습니다.", {
        description: counts.join(", "),
      });
    }
  };

  // 휴대폰이 잠들었다 깨면 그사이 이벤트를 놓친다
  const handleReconnected = () => {
    void refreshStatus();
  };

  let isInitialized = false;
  const initialize = () => {
    if (isInitialized) return;
    isInitialized = true;

    ipcRenderer.on("job-status-changed", handleStatusChanged);
    ipcRenderer.on("job-finished", handleFinished);
    window.addEventListener(WEB_RECONNECTED_EVENT, handleReconnected);
    void refreshStatus();
  };

  const cleanup = () => {
    if (!isInitialized) return;
    ipcRenderer.off("job-status-changed", handleStatusChanged);
    ipcRenderer.off("job-finished", handleFinished);
    window.removeEventListener(WEB_RECONNECTED_EVENT, handleReconnected);
    isInitialized = false;
  };

  return {
    status,
    lastFinished,
    scanSummary,
    completionId,
    isScanning,
    initialize,
    cleanup,
    dismissScanSummary,
  };
});
