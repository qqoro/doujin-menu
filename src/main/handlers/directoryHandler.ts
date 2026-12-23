import db from "../db/index.js";
import { ipc, log as console } from "../platform/index.js";
import { scanFile } from "../services/bookScan/libraryScan.js";
import { isPathAccessible } from "../services/bookScan/offline.js";
import { requestScan } from "../services/bookScan/scanJob.js";
import { getJobStatus } from "../services/jobRegistry.js";

export const handleRescanLibraryFolder = (folderPath: string) => {
  requestScan([folderPath]);
  return { success: true };
};

export const handleRescanBookMetadata = async (bookId: number) => {
  try {
    const book = await db("Book").where("id", bookId).first();
    if (!book) {
      return { success: false, error: "책을 찾을 수 없습니다." };
    }
    // scanFile은 경로가 없어도 오류를 삼키므로 여기서 걸러야 거짓 성공이 안 난다
    if (!(await isPathAccessible(book.path))) {
      return {
        success: false,
        error:
          "책 파일이나 폴더를 찾을 수 없습니다. 이름을 바꿨다면 라이브러리 폴더를 다시 스캔해 주세요.",
      };
    }

    await scanFile(book.path);
    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[Main] 책 메타데이터 재스캔 오류 (ID: ${bookId}):`, error);
    return { success: false, error: message };
  }
};

export function registerDirectoryHandlers() {
  ipc.handle("rescan-library-folder", (_event, folderPath) =>
    handleRescanLibraryFolder(folderPath),
  );
  ipc.handle("rescan-book-metadata", (_event, bookId: number) =>
    handleRescanBookMetadata(bookId),
  );
  ipc.handle("get-job-status", () => getJobStatus());
}
