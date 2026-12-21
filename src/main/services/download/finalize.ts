import { ZipArchive } from "archiver";
import { log } from "../../platform/index.js";
import { createWriteStream } from "fs";
import fs from "fs/promises";
import { pipeline } from "stream/promises";
import { store as configStore } from "../../handlers/configHandler.js";
import { scanFile } from "../bookScan/libraryScan.js";
import { runSeriesJob } from "../seriesAssignment/runner.js";
import { isPathUnder } from "../../utils/libraryPath.js";

/**
 * 이미지를 다 받은 뒤의 마무리 — 압축과 라이브러리 편입.
 * 어디서 받았는지와 무관한 단계라 다운로드 소스와 분리해 둡니다.
 */
export const finalizeDownload = async (downloadDir: string): Promise<void> => {
  const compressDownload = configStore.get("compressDownload", false);
  const compressFormat = configStore.get("compressFormat", "cbz");

  if (compressDownload) {
    const archiveFilePath = `${downloadDir}.${compressFormat}`;
    const output = createWriteStream(archiveFilePath);
    const archive = new ZipArchive({
      zlib: { level: 0 }, // 압축률 0 (무압축, 속도 우선)
    });

    archive.directory(downloadDir, false);
    try {
      // 읽기·쓰기 어느 쪽 실패든 pipeline이 reject로 돌려준다. 리스너 안에서
      // 던지면 잡을 곳이 없어 큐 루프가 그대로 멈춘다
      await Promise.all([pipeline(archive, output), archive.finalize()]);
    } catch (error) {
      await fs.rm(archiveFilePath, { force: true }).catch(() => {});
      throw error;
    }

    await fs.rm(downloadDir, { recursive: true, force: true });
  }

  const scanPath = compressDownload
    ? `${downloadDir}.${compressFormat}`
    : downloadDir;

  const libraryFolders = configStore.get("libraryFolders", []);
  const isDownloadedToLibrary = libraryFolders.some((folder) =>
    isPathUnder(scanPath, folder),
  );

  if (isDownloadedToLibrary) {
    const newBookId = await scanFile(scanPath);
    if (newBookId !== null) {
      // 감지를 기다리느라 다음 다운로드가 늦어지지 않게 한다
      runSeriesJob({ type: "assign", bookIds: [newBookId] }).catch((error) =>
        log.error("[다운로드] 시리즈 감지 실패:", error),
      );
    }
  }
};
