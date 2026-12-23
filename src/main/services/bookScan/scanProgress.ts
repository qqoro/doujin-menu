import type { LibraryScanProgress } from "../../../types/ipc.js";

/** 폴더 하나를 스캔하는 동안의 집계를 들고 있다가 진행률을 받는 쪽에 넘긴다 */
export function createScanProgress(
  folderPath: string,
  send: (progress: LibraryScanProgress) => void = () => {},
) {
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
