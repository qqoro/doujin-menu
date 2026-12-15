import { dialog, ipcMain } from "electron";
import db from "../db/index.js";
import { console } from "../main.js";
import { scanDirectory, scanFile } from "../services/bookScan/libraryScan.js";
import { isPathAccessible } from "../services/bookScan/offline.js";
import { broadcast } from "../utils/broadcast.js";
import { whereUnderPath } from "../utils/libraryPath.js";

export const handleAddBooksFromDirectory = async () => {
  const { filePaths } = await dialog.showOpenDialog({
    properties: ["openDirectory"],
  });

  if (!filePaths || filePaths.length === 0) {
    return;
  }

  const directoryPath = filePaths[0];
  const { added, updated, deleted } = await scanDirectory(directoryPath);
  console.log(
    `[Main] ${directoryPath}에 대한 초기 스캔 완료: 추가 ${added}, 업데이트 ${updated}, 삭제 ${deleted}`,
  );
};

export const handleSelectFolder = async () => {
  const { filePaths } = await dialog.showOpenDialog({
    properties: ["openDirectory"],
  });

  if (filePaths && filePaths.length > 0) {
    return { success: true, path: filePaths[0] };
  } else {
    return { success: false };
  }
};

export const handleRescanLibraryFolder = async (folderPath: string) => {
  try {
    const { added, updated, deleted, offline } =
      await scanDirectory(folderPath);

    if (offline) {
      // 이번에 전환된 수가 아닌 현재 오프라인 상태인 전체 권수를 집계 (재스캔 반복 시에도 정확)
      const offlineTotalResult = await db("Book")
        .where(whereUnderPath("path", folderPath))
        .where("is_offline", true)
        .count("* as count")
        .first();
      const offlineCount = offlineTotalResult
        ? (offlineTotalResult.count as number)
        : 0;
      console.log(
        `[Main] ${folderPath} 접근 불가 — ${offlineCount}권 오프라인 처리`,
      );
      return {
        success: true,
        added,
        updated,
        deleted,
        offline: true,
        offlineCount,
      };
    }

    console.log(
      `[Main] ${folderPath}에 대한 재스캔 완료: 추가 ${added}, 업데이트 ${updated}, 삭제 ${deleted}`,
    );
    // 목록 화면은 이 신호로만 다시 읽는다. 표지까지 만든 뒤에 보낸다
    broadcast("books-updated");
    return { success: true, added, updated, deleted, offline: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`${folderPath} 폴더 재스캔 오류:`, error);
    return { success: false, error: message };
  }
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
  ipcMain.handle("add-books-from-directory", (_event) =>
    handleAddBooksFromDirectory(),
  );
  ipcMain.handle("select-folder", (_event) => handleSelectFolder());
  ipcMain.handle("rescan-library-folder", (_event, folderPath) =>
    handleRescanLibraryFolder(folderPath),
  );
  ipcMain.handle("rescan-book-metadata", (_event, bookId: number) =>
    handleRescanBookMetadata(bookId),
  );
}
