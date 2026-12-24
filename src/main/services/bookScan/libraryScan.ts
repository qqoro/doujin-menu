import type { LibraryScanProgress } from "../../../types/ipc.js";
import db from "../../db/index.js";
import { log as console } from "../../platform/index.js";
import { broadcast } from "../../utils/broadcast.js";
import { restoreArchivedBooks } from "../bookArchive/archive.js";
import { countBookEntries, scanBookEntries } from "./entryWalk.js";
import { cleanupMissingBooks, relinkMovedBooks } from "./missingBooks.js";
import {
  isLibraryRootReady,
  markBooksOfflineUnderPath,
  restoreBooksOnlineUnderPath,
} from "./offline.js";
import { loadScanCache, type ScanCacheEntry } from "./scanCache.js";
import { createScanProgress } from "./scanProgress.js";
import { detectSeriesForNewBooks } from "./seriesStage.js";
import { generateThumbnails } from "./thumbnailStage.js";

export { cleanupMissingBooks } from "./missingBooks.js";
export { scanFile } from "./singleBook.js";

/**
 * 라이브러리 폴더 하나를 스캔한다.
 * force면 증분 캐시를 무시하고 모든 책을 다시 읽는다. (수동 전체 재스캔)
 */
export async function scanDirectory(
  directoryPath: string,
  options: {
    force?: boolean;
    onProgress?: (progress: LibraryScanProgress) => void;
  } = {},
): Promise<{
  processed: number;
  added: number;
  updated: number;
  deleted: number;
  foundPaths: Set<string>;
  offline?: boolean; // 루트에 접근할 수 없거나 비어 있어 오프라인 처리됨
  offlineCount?: number; // 오프라인 처리된 책 수
}> {
  const { force = false } = options;
  console.log(
    `[Main] 디렉토리 스캔 중 (fast-glob 스트림 사용): ${directoryPath}`,
  );

  const scanCache = force
    ? new Map<string, ScanCacheEntry>()
    : await loadScanCache(directoryPath);
  const progress = createScanProgress(directoryPath, options.onProgress);

  try {
    // 외장하드 분리 등으로 루트가 없거나 텅 비었으면 삭제 대신 오프라인으로 표시한다 (데이터 보존)
    if (!(await isLibraryRootReady(directoryPath))) {
      const offlineCount = await markBooksOfflineUnderPath(directoryPath);
      console.warn(
        `[Main] 라이브러리 폴더에 접근할 수 없거나 비어 있음: ${directoryPath} — ${offlineCount}권을 오프라인으로 표시`,
      );
      progress.complete();
      return {
        processed: 0,
        added: 0,
        updated: 0,
        deleted: 0,
        foundPaths: new Set(),
        offline: true,
        offlineCount,
      };
    }
    await restoreBooksOnlineUnderPath(directoryPath);

    progress.report("counting");
    console.log(`[Main] 파일 수 카운트 중...`);
    progress.counts.total = await countBookEntries(directoryPath);
    console.log(`[Main] 총 ${progress.counts.total}개의 항목을 스캔합니다.`);
    progress.report("scanning");

    const walked = await scanBookEntries(directoryPath, scanCache, progress);
    const { foundPaths } = walked;
    let { newBookIds, thumbnailIds } = walked;

    const relinked = await relinkMovedBooks(
      directoryPath,
      foundPaths,
      newBookIds,
    );
    if (relinked.length > 0) {
      const droppedIds = new Set(relinked.map((pair) => pair.addedId));
      const keep = (bookId: number) => !droppedIds.has(bookId);
      newBookIds = newBookIds.filter(keep);
      thumbnailIds = thumbnailIds.filter(keep);
      progress.counts.added -= relinked.length;
      progress.counts.updated += relinked.length;
    }

    // 삭제 직전에 루트 접근을 다시 확인한다
    const cleanupResult = await cleanupMissingBooks(directoryPath, foundPaths);
    progress.counts.deleted = cleanupResult.deleted;

    // 다시 연결과 정리가 끝난 뒤여야 한다. 새 행에 먼저 돌려주면 그 행이 다시 연결에서
    // 지워질 때 기록도 함께 사라진다
    const restored = await db.transaction((trx) =>
      restoreArchivedBooks(trx, newBookIds),
    );
    // 열람 기록이 다른 책 id로 옮겨 갔으니 읽음 기록 화면이 다시 읽어야 한다
    if (restored.length > 0 || cleanupResult.deleted > 0) {
      broadcast("book-history-updated");
    }

    if (!cleanupResult.offline) {
      await db("LibraryFolderScan")
        .insert({ path: directoryPath, scanned_at: new Date().toISOString() })
        .onConflict("path")
        .merge();
    }

    await generateThumbnails(directoryPath, thumbnailIds, progress);
    await detectSeriesForNewBooks(newBookIds, progress);
    progress.complete();

    return {
      processed: progress.counts.processed,
      added: progress.counts.added,
      updated: progress.counts.updated,
      deleted: progress.counts.deleted,
      foundPaths,
      offline: cleanupResult.offline,
    };
  } catch (error) {
    console.error(`[Main] 디렉토리 스캔 중 오류: ${directoryPath}`, error);
    throw error;
  }
}
