import type { LibraryScanProgress } from "../../../types/ipc.js";
import { broadcast } from "../../utils/broadcast.js";

const BROADCAST_INTERVAL = 100;
let lastBroadcastTime = 0;

// 시작(counting)과 완료(completed)는 놓치면 배너가 안 뜨거나 안 닫히므로 간격 제한 없이 보낸다
function send(progress: LibraryScanProgress) {
  const now = Date.now();
  if (
    now - lastBroadcastTime < BROADCAST_INTERVAL &&
    progress.phase !== "completed" &&
    progress.phase !== "counting"
  ) {
    return;
  }
  lastBroadcastTime = now;

  broadcast("library-scan-progress", progress);
}

/** 폴더 하나를 스캔하는 동안의 집계를 들고 있다가 진행률 알림으로 내보낸다 */
export function createScanProgress(folderPath: string) {
  const counts = { processed: 0, total: 0, added: 0, updated: 0, deleted: 0 };
  let currentFile: string | null = null;

  const report = (
    phase: LibraryScanProgress["phase"],
    override: Partial<
      Pick<LibraryScanProgress, "progress" | "currentFile">
    > = {},
  ) => {
    send({
      folderPath,
      phase,
      progress:
        counts.total > 0
          ? Math.round((counts.processed / counts.total) * 100)
          : 0,
      currentFile,
      processedCount: counts.processed,
      totalCount: counts.total,
      addedCount: counts.added,
      updatedCount: counts.updated,
      deletedCount: counts.deleted,
      ...override,
    });
  };

  return {
    counts,
    setCurrentFile(name: string) {
      currentFile = name;
    },
    report,
    complete() {
      report("completed", { progress: 100, currentFile: null });
    },
  };
}

export type ScanProgress = ReturnType<typeof createScanProgress>;
