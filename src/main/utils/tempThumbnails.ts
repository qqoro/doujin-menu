import fs from "fs/promises";
import path from "path";
import { log } from "../platform/index.js";

/** 임시 썸네일 보관 기간. 이 기간이 지난 파일은 시작할 때 지운다 */
const TEMP_THUMBNAIL_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

/**
 * 다운로더 임시 썸네일 중 오래된 것을 지운다.
 *
 * 설정 화면에 수동 삭제(`clear-temp-files`)가 있지만 그것만으로는 계속 쌓이기만
 * 한다. 다운로더를 쓸수록 늘어나는 폴더라 자동 정리가 필요하다.
 *
 * 시작을 막지 않도록 await하지 않고 부르며, 실패는 로그만 남긴다.
 */
export async function pruneTempThumbnails(dir: string): Promise<void> {
  try {
    const entries = await fs.readdir(dir);
    const threshold = Date.now() - TEMP_THUMBNAIL_MAX_AGE;
    let removed = 0;

    for (const entry of entries) {
      const filePath = path.join(dir, entry);
      try {
        const stat = await fs.stat(filePath);
        if (!stat.isFile() || stat.mtimeMs >= threshold) continue;
        await fs.unlink(filePath);
        removed++;
      } catch {
        // 개별 파일 실패는 무시한다 (사용 중이거나 이미 지워진 경우)
      }
    }

    if (removed > 0) {
      log.info(`[Main] 오래된 임시 썸네일 ${removed}개 정리`);
    }
  } catch (error) {
    log.error("[Main] 임시 썸네일 정리 실패:", error);
  }
}
