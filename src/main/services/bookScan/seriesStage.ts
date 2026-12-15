import {
  getPrefixIndex,
  handleAutoDetectSeriesForBook,
  rebuildPrefixIndex,
} from "../../handlers/seriesCollectionHandler.js";
import { console } from "../../main.js";
import type { ScanProgress } from "./scanProgress.js";

/** 새로 들어온 책만 한 권씩 시리즈에 맞춰 본다 */
export async function detectSeriesForNewBooks(
  bookIds: number[],
  progress: ScanProgress,
) {
  if (bookIds.length === 0) return;

  // PrefixIndex가 없으면 먼저 구축 (폴백 경로의 전체 로드 방지)
  if (!getPrefixIndex()) {
    console.log("[Main] PrefixIndex가 없음. 스캔 전 구축 시작...");
    await rebuildPrefixIndex();
    console.log("[Main] PrefixIndex 구축 완료.");
  }

  console.log(
    `[Main] ${bookIds.length}권의 새 책 추가됨. 전체 시리즈 자동 감지 시작...`,
  );
  progress.report("series", {
    progress: 0,
    currentFile: "시리즈 자동 감지 중...",
  });

  let seriesCreated = 0;
  let seriesMatched = 0;
  for (const bookId of bookIds) {
    try {
      const result = await handleAutoDetectSeriesForBook(bookId);
      if (result.matched) {
        if (result.action === "new_series") seriesCreated++;
        else seriesMatched++;
      }
    } catch (error) {
      console.error(`[Main] 책 ${bookId} 시리즈 감지 실패:`, error);
    }
  }

  if (seriesCreated > 0 || seriesMatched > 0) {
    console.log(
      `[Main] 증분 시리즈 감지 완료: ${seriesCreated}개 새 시리즈 생성, ${seriesMatched}개 기존 시리즈에 추가`,
    );
  }
}
