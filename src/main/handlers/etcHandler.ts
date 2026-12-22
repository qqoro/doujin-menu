import fg from "fast-glob";
import fs from "fs/promises";
import path from "path";
import { hitomi } from "../services/hitomi/client.js";
import { buildInfoContent } from "../services/hitomi/gallery.js";
import { sendTo } from "../utils/broadcast.js";
import { zipHasEntry } from "../utils/zipPages.js";
import { IGNORED_GLOBS } from "../utils/systemFolders.js";
import {
  fileMtimeOrNull,
  innerInfoPathFor,
  isArchivePath,
  sidecarPathFor,
} from "../services/bookInfo/infoFile.js";
import {
  ipc,
  log as console,
  platform,
  type InvokeEvent,
} from "../platform/index.js";
import { store as configStore } from "./configHandler.js";

export async function getDirSize(dirPath: string): Promise<number> {
  try {
    const stats = await fs.lstat(dirPath).catch(() => null);
    if (!stats) {
      return 0;
    }
    if (!stats.isDirectory()) {
      return stats.size;
    }

    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const sizes = await Promise.all(
      entries.map((entry) => {
        const fullPath = path.join(dirPath, entry.name);
        return getDirSize(fullPath);
      }),
    );

    return sizes.reduce((acc, size) => acc + size, 0);
  } catch (error) {
    console.error(`Error calculating size for ${dirPath}:`, error);
    return 0;
  }
}

export function formatBytes(bytes: number, decimals = 2) {
  if (bytes === 0) {
    return "0 Bytes";
  }
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(dm)} ${sizes[i]}`;
}

interface InfoTarget {
  itemPath: string;
  isArchive: boolean;
}

/**
 * 스캐너가 이미 읽을 info가 있는지. 있는데 새로 쓰면 그쪽을 덮어 버린다.
 * 폴더는 안쪽·옆 파일 어느 쪽이든, 압축은 옆 파일 또는 압축 안의 info.txt.
 */
async function hasInfoFile({ itemPath, isArchive }: InfoTarget) {
  if ((await fileMtimeOrNull(sidecarPathFor(itemPath))) !== null) return true;
  return isArchive
    ? zipHasEntry(itemPath, "info.txt")
    : (await fileMtimeOrNull(innerInfoPathFor(itemPath))) !== null;
}

export async function handleGenerateMissingInfoFiles(
  event: InvokeEvent,
  pattern: string,
) {
  const libraryFolders = configStore.get("libraryFolders", []);
  if (!libraryFolders.length) {
    return {
      success: true,
      data: { createdCount: 0, skippedCount: 0, errorCount: 0 },
      message: "라이브러리 폴더가 설정되지 않았습니다.",
    };
  }

  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch (e) {
    return {
      success: false,
      error: `잘못된 정규식입니다: ${(e as Error).message}`,
      data: { createdCount: 0, skippedCount: 0, errorCount: 0 },
    };
  }

  let createdCount = 0;
  let skippedCount = 0;
  let errorCount = 0;
  let processedCount = 0;

  // 1. fast-glob로 모든 하위 폴더와 압축 파일 찾기 (중첩 폴더 포함)
  const targets: InfoTarget[] = [];
  for (const folderPath of libraryFolders) {
    try {
      const entries = await fg(["**/*"], {
        cwd: folderPath,
        absolute: true,
        onlyFiles: false,
        objectMode: true,
        deep: 100,
        ignore: IGNORED_GLOBS,
      });
      for (const entry of entries) {
        if (entry.dirent.isDirectory()) {
          targets.push({ itemPath: entry.path, isArchive: false });
        } else if (entry.dirent.isFile() && isArchivePath(entry.path)) {
          targets.push({ itemPath: entry.path, isArchive: true });
        }
      }
    } catch (error) {
      console.error(
        `Error scanning library folder ${folderPath} with fast-glob:`,
        error,
      );
    }
  }

  const total = targets.length;

  sendTo(event.sender, "info-generation-progress", {
    total,
    current: 0,
    message: "작업을 시작합니다...",
  });

  // 2. 각 항목에 대해 info.txt 생성. 압축 파일은 옆 파일로 쓴다
  for (const target of targets) {
    processedCount++;
    const displayName = path.basename(target.itemPath);
    let statusMessage: string;

    try {
      if (await hasInfoFile(target)) {
        statusMessage = `건너뜀 (파일 있음): ${displayName}`;
        skippedCount++;
      } else {
        const name = target.isArchive
          ? path.basename(target.itemPath, path.extname(target.itemPath))
          : displayName;
        const match = RegExp(regex).exec(name);
        if (match?.[1]) {
          const galleryId = parseInt(match[1], 10);
          try {
            const gallery = await hitomi.galleries.retrieve(galleryId);
            const infoFilePath = target.isArchive
              ? sidecarPathFor(target.itemPath)
              : innerInfoPathFor(target.itemPath);
            await fs.writeFile(infoFilePath, buildInfoContent(gallery));
            statusMessage = `생성 완료: ${displayName}`;
            createdCount++;
          } catch (error) {
            console.error(
              `Error fetching gallery info for ID ${galleryId}`,
              error,
            );
            statusMessage = `오류 (정보 조회 실패): ${displayName}`;
            errorCount++;
          }
        } else {
          statusMessage = `건너뜀 (패턴 불일치): ${displayName}`;
          skippedCount++;
        }
      }
    } catch (error) {
      console.error(`Error checking info file for ${target.itemPath}`, error);
      statusMessage = `오류 (파일 확인 실패): ${displayName}`;
      errorCount++;
    }

    sendTo(event.sender, "info-generation-progress", {
      total,
      current: processedCount,
      message: statusMessage,
    });
  }

  const finalMessage = `작업 완료: ${createdCount}개 생성, ${skippedCount}개 건너뜀, ${errorCount}개 오류`;
  sendTo(event.sender, "info-generation-progress", {
    total,
    current: total,
    message: finalMessage,
  });

  return {
    success: true,
    data: { createdCount, skippedCount, errorCount },
    message: finalMessage,
  };
}

/**
 * '기타' 기능 관련 IPC 핸들러를 등록합니다.
 */
export function registerEtcHandlers() {
  // 앱 버전 반환
  ipc.handle("get-app-version", () => {
    return platform().app.version;
  });

  ipc.handle("get-temp-files-size", async () => {
    try {
      const tempPath = [
        path.join(platform().paths.userData, "downloader_temp_thumbnails"),
        path.join(platform().paths.userData, "temp_cover"),
        path.join(platform().paths.userData, "temp_external"),
      ];
      const totalSize = (
        await Promise.all(tempPath.map((path) => getDirSize(path)))
      ).reduce((p, c) => p + c, 0);
      return { success: true, data: formatBytes(totalSize) };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  ipc.handle("clear-temp-files", async () => {
    try {
      const tempPath = [
        path.join(platform().paths.userData, "downloader_temp_thumbnails"),
        path.join(platform().paths.userData, "temp_cover"),
        path.join(platform().paths.userData, "temp_external"),
      ];

      for (const temp of tempPath) {
        // temp_external은 앱 종료 시 폴더째 지워진다. 없는 게 정상.
        const list = await fs.readdir(temp).catch(() => [] as string[]);
        await Promise.allSettled(
          list.map(async (file) => {
            await fs.rm(path.join(temp, file), {
              force: true,
              recursive: true,
            });
          }),
        );
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  ipc.handle("generate-missing-info-files", (event, pattern: string) =>
    handleGenerateMissingInfoFiles(event, pattern),
  );
}
