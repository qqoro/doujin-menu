import fg from "fast-glob";
import fs from "fs/promises";
import path from "path";
import db from "../db/index.js";
import { hitomi } from "../services/hitomi/client.js";
import { buildInfoContent } from "../services/hitomi/gallery.js";
import type { InfoLookupPendingBook } from "../../types/ipc.js";
import { scanFile } from "../services/bookScan/libraryScan.js";
import {
  createGalleryFinder,
  type GalleryFinder,
} from "../services/infoLookup/galleryFinder.js";
import {
  findPendingLookup,
  listPendingLookups,
  removePendingLookup,
  replacePendingLookups,
  type PendingLookup,
} from "../services/infoLookup/pendingStore.js";
import { startJob, type JobContext } from "../services/jobRegistry.js";
import { toNativePath } from "../utils/libraryPath.js";
import { zipHasEntry } from "../utils/zipPages.js";
import { IGNORED_GLOBS } from "../utils/systemFolders.js";
import {
  fileMtimeOrNull,
  innerInfoPathFor,
  isArchivePath,
  resolveInfoWriteTarget,
  sidecarPathFor,
} from "../services/bookInfo/infoFile.js";
import { ipc, log as console, platform } from "../platform/index.js";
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

/** 이름에 ID가 없는 책을 작가·제목·표지로 찾는 데 필요한 것 */
export interface InfoLookup {
  /** 스캔된 책. 키는 DB에 저장된 경로 */
  books: Map<string, { pageCount: number; coverHash: string | null }>;
  finder: GalleryFinder;
}

async function createInfoLookup(language: string): Promise<InfoLookup> {
  const rows: {
    path: string;
    page_count: number;
    cover_hash: string | null;
  }[] = await db("Book").select("path", "page_count", "cover_hash");
  return {
    books: new Map(
      rows.map((row) => [
        row.path,
        { pageCount: row.page_count, coverHash: row.cover_hash },
      ]),
    ),
    finder: createGalleryFinder(language),
  };
}

/** info.txt 일괄 생성을 시작한다. 이미 돌고 있으면 새로 시작하지 않는다 */
export function handleGenerateMissingInfoFiles({
  pattern,
  lookupLanguage,
}: {
  pattern: string;
  lookupLanguage: string | null;
}) {
  const libraryFolders = configStore.get("libraryFolders", []);
  if (!libraryFolders.length) {
    return { success: false, error: "라이브러리 폴더가 설정되지 않았습니다." };
  }

  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch (e) {
    return {
      success: false,
      error: `잘못된 정규식입니다: ${(e as Error).message}`,
    };
  }

  startJob(
    "infoGeneration",
    { total: 0, current: 0, message: "대상을 찾는 중..." },
    async (ctx) =>
      generateMissingInfoFiles(
        libraryFolders,
        regex,
        ctx,
        lookupLanguage ? await createInfoLookup(lookupLanguage) : undefined,
      ),
  );
  return { success: true };
}

export async function generateMissingInfoFiles(
  libraryFolders: string[],
  regex: RegExp,
  ctx: JobContext<"infoGeneration">,
  lookup?: InfoLookup,
) {
  let createdCount = 0;
  let notFoundCount = 0;
  const pending: PendingLookup[] = [];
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

  ctx.update(
    { total, current: 0, message: "작업을 시작합니다..." },
    { immediate: true },
  );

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
        const galleryId = match?.[1] ? parseInt(match[1], 10) : null;
        // 책이 들어 있는 상위 폴더도 대상에 섞여 있다. 스캔된 책만 찾아본다
        const book = lookup?.books.get(toNativePath(target.itemPath));
        if (galleryId === null && !book) {
          statusMessage = `건너뜀 (패턴 불일치): ${displayName}`;
          skippedCount++;
        } else {
          try {
            const found =
              galleryId !== null
                ? {
                    matched: await hitomi.galleries.retrieve(galleryId),
                    candidates: [],
                  }
                : await lookup!.finder.find({ name, ...book! });
            if (found.matched) {
              const infoFilePath = target.isArchive
                ? sidecarPathFor(target.itemPath)
                : innerInfoPathFor(target.itemPath);
              await fs.writeFile(infoFilePath, buildInfoContent(found.matched));
              statusMessage = `생성 완료: ${displayName}`;
              createdCount++;
            } else if (found.candidates.length > 0) {
              pending.push({
                path: toNativePath(target.itemPath),
                candidates: found.candidates.map((candidate) => ({
                  id: candidate.gallery.id,
                  title: candidate.gallery.title.display,
                  pageCount: candidate.gallery.files.length,
                  language:
                    candidate.gallery.language?.localName ||
                    candidate.gallery.language?.name ||
                    null,
                  thumbnailUrl: candidate.thumbnailUrl,
                  sameCover: candidate.sameCover,
                })),
              });
              statusMessage = `확인 필요: ${displayName}`;
            } else {
              statusMessage = `못 찾음: ${displayName}`;
              notFoundCount++;
            }
          } catch (error) {
            console.error(`Error fetching gallery info for ${name}`, error);
            statusMessage = `오류 (정보 조회 실패): ${displayName}`;
            errorCount++;
          }
        }
      }
    } catch (error) {
      console.error(`Error checking info file for ${target.itemPath}`, error);
      statusMessage = `오류 (파일 확인 실패): ${displayName}`;
      errorCount++;
    }

    ctx.update({ current: processedCount, message: statusMessage });
  }

  if (lookup) replacePendingLookups(pending);

  return {
    createdCount,
    pendingCount: pending.length,
    notFoundCount,
    skippedCount,
    errorCount,
  };
}

/** 사람이 골라야 하는 책. 그사이 지워졌거나 정보가 생긴 책은 뺀다 */
export async function handleGetInfoLookupPending(): Promise<
  InfoLookupPendingBook[]
> {
  const entries = listPendingLookups();
  if (entries.length === 0) return [];

  const rows: {
    id: number;
    path: string;
    title: string;
    cover_path: string | null;
    page_count: number;
  }[] = await db("Book")
    .whereNull("hitomi_id")
    .select("id", "path", "title", "cover_path", "page_count");
  const books = new Map(rows.map((row) => [row.path, row]));

  return entries.flatMap((entry) => {
    const book = books.get(entry.path);
    return book
      ? [
          {
            bookId: book.id,
            path: book.path,
            title: book.title,
            coverPath: book.cover_path,
            pageCount: book.page_count,
            candidates: entry.candidates,
          },
        ]
      : [];
  });
}

/**
 * 고른 갤러리로 info.txt를 쓰고 그 책을 다시 읽는다.
 *
 * 목록에 있는 책과 그 후보만 받는다. 경로와 번호를 그대로 믿으면 로그인한
 * 브라우저가 서버의 아무 경로에나 파일을 쓸 수 있다.
 */
export async function handleResolveInfoLookup({
  path: bookPath,
  galleryId,
}: {
  path: string;
  galleryId: number | null;
}) {
  try {
    const entry = findPendingLookup(bookPath);
    if (!entry) return { success: false, error: "목록에 없는 책입니다." };
    if (galleryId === null) {
      removePendingLookup(bookPath, true);
      return { success: true };
    }
    if (!entry.candidates.some((candidate) => candidate.id === galleryId)) {
      return { success: false, error: "이 책의 후보가 아닙니다." };
    }

    const gallery = await hitomi.galleries.retrieve(galleryId);
    const target = await resolveInfoWriteTarget(bookPath);
    await fs.writeFile(target.path, buildInfoContent(gallery), "utf-8");
    await scanFile(bookPath);
    removePendingLookup(bookPath);
    return { success: true };
  } catch (error) {
    console.error(`info.txt 후보 저장 오류 (${bookPath}):`, error);
    return { success: false, error: (error as Error).message };
  }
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

  ipc.handle("get-info-lookup-pending", () => handleGetInfoLookupPending());
  ipc.handle("resolve-info-lookup", (_event, request) =>
    handleResolveInfoLookup(request),
  );
  ipc.handle("generate-missing-info-files", (_event, request) =>
    handleGenerateMissingInfoFiles(request),
  );
}
