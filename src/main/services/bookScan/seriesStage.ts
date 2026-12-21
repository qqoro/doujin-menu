import { log as console } from "../../platform/index.js";
import { runSeriesJob } from "../seriesAssignment/runner.js";
import type { ScanProgress } from "./scanProgress.js";

/** 새로 들어온 책을 시리즈에 넣는다. 실패해도 스캔 결과는 그대로 둔다 */
export async function detectSeriesForNewBooks(
  bookIds: number[],
  progress: ScanProgress,
) {
  if (bookIds.length === 0) return;

  progress.report("series", {
    progress: 0,
    currentFile: "시리즈 자동 감지 중...",
  });
  try {
    const { created, updated } = await runSeriesJob({
      type: "assign",
      bookIds,
    });
    console.log(
      `[Main] 새 책 ${bookIds.length}권 시리즈 감지: ${created}개 생성, ${updated}개 변경`,
    );
  } catch (error) {
    console.error("[Main] 새 책 시리즈 감지 실패:", error);
  }
}
