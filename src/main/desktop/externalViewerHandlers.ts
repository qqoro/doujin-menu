import { spawn } from "child_process";
import { ipcMain } from "electron";
import { existsSync } from "fs";
import fs from "fs/promises";
import path from "path";
import db from "../db/index.js";
import { store } from "../handlers/configHandler.js";
import { log, platform } from "../platform/index.js";
import { sortImageFiles } from "../utils/imageFiles.js";
import { getZipPageNames, readZipPage } from "../utils/zipPages.js";

/**
 * 설정된 외부 프로그램을 PC에서 띄우는 채널.
 * 프로세스를 실행하므로 화면이 있는 PC 앱에서만 등록한다.
 */
export function registerDesktopExternalViewerHandlers() {
  ipcMain.handle(
    "open-with-external-program",
    async (
      _event,
      { bookId, pageIndex }: { bookId: number; pageIndex: number },
    ) => {
      try {
        // 설정에서 프로그램 경로 가져오기
        const programPath = store.get("externalImageViewerPath", "");
        if (!programPath) {
          return {
            success: false,
            error: "외부 프로그램이 설정되지 않았습니다.",
          };
        }
        if (!existsSync(programPath)) {
          return { success: false, error: "프로그램을 찾을 수 없습니다." };
        }

        // 책 정보 조회
        const book = await db("Book").where("id", bookId).first();
        if (!book || !book.path) {
          return { success: false, error: "책을 찾을 수 없습니다." };
        }

        const bookPath = book.path;
        let imagePath: string;

        // 폴더 형식인 경우
        const isDirectory = await fs
          .stat(bookPath)
          .then((stat) => stat.isDirectory())
          .catch(() => false);

        if (isDirectory) {
          const imageFiles = sortImageFiles(await fs.readdir(bookPath));

          if (pageIndex < 0 || pageIndex >= imageFiles.length) {
            return { success: false, error: "페이지를 찾을 수 없습니다." };
          }
          imagePath = path.join(bookPath, imageFiles[pageIndex]);
        } else if (/\.(cbz|zip)$/i.exec(bookPath)) {
          // ZIP/CBZ 형식인 경우: 임시 파일로 추출
          imagePath = await extractPageFromZip(bookPath, bookId, pageIndex);
        } else {
          return { success: false, error: "지원하지 않는 형식입니다." };
        }

        // 외부 프로그램 실행 (fire-and-forget)
        const child = spawn(programPath, [imagePath], {
          detached: true,
          stdio: "ignore",
        });
        child.unref();

        return { success: true };
      } catch (error) {
        log.error("[EtcHandler] 외부 프로그램 실행 실패:", error);
        return { success: false, error: (error as Error).message };
      }
    },
  );

  ipcMain.handle(
    "open-book-with-external-viewer",
    async (_event, { bookId }: { bookId: number }) => {
      try {
        const book = await db("Book").where("id", bookId).first();
        if (!book || !book.path) {
          return { success: false, error: "책을 찾을 수 없습니다." };
        }

        const bookPath = book.path;
        const isDirectory = await fs
          .stat(bookPath)
          .then((stat) => stat.isDirectory())
          .catch(() => false);
        const isArchive = /\.(cbz|zip)$/i.test(bookPath);

        let programPath: string;
        let targetPath: string;

        if (isArchive) {
          // 압축 파일인 경우 압축파일 뷰어로 실행
          programPath = store.get("externalArchiveViewerPath", "");
          if (!programPath) {
            return {
              success: false,
              error: "압축파일 뷰어가 설정되지 않았습니다.",
            };
          }
          targetPath = bookPath;
        } else if (isDirectory) {
          // 폴더인 경우 이미지 뷰어로 첫 번째 이미지 파일 실행
          programPath = store.get("externalImageViewerPath", "");
          if (!programPath) {
            return {
              success: false,
              error: "이미지 뷰어가 설정되지 않았습니다.",
            };
          }
          const imageFiles = sortImageFiles(await fs.readdir(bookPath));
          if (imageFiles.length === 0) {
            return { success: false, error: "이미지 파일을 찾을 수 없습니다." };
          }
          targetPath = path.join(bookPath, imageFiles[0]);
        } else {
          return { success: false, error: "지원하지 않는 형식입니다." };
        }

        if (!existsSync(programPath)) {
          return { success: false, error: "프로그램을 찾을 수 없습니다." };
        }

        // 외부 뷰어 실행 (fire-and-forget)
        const child = spawn(programPath, [targetPath], {
          detached: true,
          stdio: "ignore",
        });
        child.unref();

        return { success: true };
      } catch (error) {
        log.error("[EtcHandler] 외부 프로그램 실행 실패:", error);
        return { success: false, error: (error as Error).message };
      }
    },
  );
}

/** ZIP/CBZ에서 특정 페이지를 임시 파일로 추출 */
async function extractPageFromZip(
  zipPath: string,
  bookId: number,
  pageIndex: number,
): Promise<string> {
  const fileNames = await getZipPageNames(zipPath);

  if (pageIndex < 0 || pageIndex >= fileNames.length) {
    throw new Error("페이지를 찾을 수 없습니다.");
  }

  const ext = path.extname(fileNames[pageIndex]).toLowerCase();
  const tempDir = path.join(platform().paths.userData, "temp_external");
  await fs.mkdir(tempDir, { recursive: true });
  const tempFilePath = path.join(tempDir, `${bookId}_${pageIndex}${ext}`);

  if (existsSync(tempFilePath)) {
    return tempFilePath;
  }

  const page = await readZipPage(zipPath, pageIndex);
  if (!page) {
    throw new Error("페이지를 찾을 수 없습니다.");
  }

  await fs.writeFile(tempFilePath, page.buffer);
  return tempFilePath;
}
