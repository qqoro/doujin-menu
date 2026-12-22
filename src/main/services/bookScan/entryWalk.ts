import fg from "fast-glob";
import fs from "fs/promises";
import type { Knex } from "knex";
import path from "path";
import db from "../../db/index.js";
import { isPathTooLong, toNativePath } from "../../utils/libraryPath.js";
import { IGNORED_GLOBS } from "../../utils/systemFolders.js";
import { log as console } from "../../platform/index.js";
import { fileMtimeOrNull, sidecarPathFor } from "../bookInfo/infoFile.js";
import { readBookFromDisk } from "./bookReader.js";
import { writeScannedBook, type ScannedBook } from "./bookWriter.js";
import {
  countFolderImages,
  folderInfoMtime,
  isFolderUnchanged,
  isZipUnchanged,
  type ScanCacheEntry,
} from "./scanCache.js";
import type { ScanProgress } from "./scanProgress.js";

const MAX_SCAN_DEPTH = 100;
// 한 번에 저장하는 책 수. 메모리에 쌓아 두는 양의 상한이기도 하다
const CHUNK_SIZE = 100;

const walk = (directoryPath: string) =>
  fg.stream(["**/*"], {
    cwd: directoryPath,
    absolute: true,
    deep: MAX_SCAN_DEPTH,
    ignore: IGNORED_GLOBS,
    onlyFiles: false,
    objectMode: true,
  });

// dirent를 써서 항목마다 fs.stat을 부르지 않는다
function bookEntryAt(entry: unknown) {
  const { path: rawPath, dirent } = entry as fg.Entry;
  const itemPath = toNativePath(rawPath);
  const ext = path.extname(itemPath).toLowerCase();
  const isDirectory = dirent.isDirectory();
  const isFile = dirent.isFile();
  const isZip = isFile && (ext === ".cbz" || ext === ".zip");
  return { itemPath, isDirectory, isFile, isZip };
}

/** 책이 될 수 있는 항목(폴더와 압축 파일) 수. 진행률의 분모가 된다 */
export async function countBookEntries(directoryPath: string) {
  let count = 0;
  for await (const entry of walk(directoryPath)) {
    const { isDirectory, isZip } = bookEntryAt(entry);
    if (isDirectory || isZip) count++;
  }
  return count;
}

async function statOrNull(itemPath: string) {
  try {
    const stat = await fs.stat(itemPath);
    return { mtimeMs: stat.mtimeMs, size: stat.size };
  } catch {
    return null;
  }
}

async function isUnchanged(
  itemPath: string,
  isZip: boolean,
  stat: { mtimeMs: number; size: number },
  cached: ScanCacheEntry,
) {
  if (isZip) {
    return isZipUnchanged(
      cached,
      stat.mtimeMs,
      stat.size,
      await fileMtimeOrNull(sidecarPathFor(itemPath)),
    );
  }
  return isFolderUnchanged(
    cached,
    stat.mtimeMs,
    await countFolderImages(itemPath),
    await folderInfoMtime(itemPath),
  );
}

async function saveBatch(batch: ScannedBook[], trx: Knex.Transaction) {
  let added = 0;
  let updated = 0;
  const newBookIds: number[] = [];
  const thumbnailNeeded: number[] = [];

  const existingBooks = await trx("Book")
    .select("id", "path", "cover_path")
    .whereIn(
      "path",
      batch.map((scanned) => scanned.bookData.path),
    );

  for (const scanned of batch) {
    const written = await writeScannedBook(
      trx,
      scanned,
      existingBooks.find((book) => book.path === scanned.bookData.path),
    );
    if (written.created) {
      added++;
      newBookIds.push(written.bookId);
    } else {
      updated++;
    }
    if (written.needsThumbnail) thumbnailNeeded.push(written.bookId);
  }

  return { added, updated, newBookIds, thumbnailNeeded };
}

/**
 * 폴더를 훑으며 바뀐 책만 다시 읽어 저장한다.
 *
 * foundPaths에는 디스크에 있는 책의 경로가 모두 담긴다. 여기 없는 책은 뒤 단계에서
 * 사라진 책으로 보고 지우므로, 건너뛴 책도 빠짐없이 넣어야 한다.
 */
export async function scanBookEntries(
  directoryPath: string,
  scanCache: Map<string, ScanCacheEntry>,
  progress: ScanProgress,
) {
  const foundPaths = new Set<string>();
  const newBookIds: number[] = [];
  const thumbnailIds: number[] = [];
  const pending: ScannedBook[] = [];

  const savePending = async () => {
    await db.transaction(async (trx) => {
      const result = await saveBatch(pending, trx);
      progress.counts.added += result.added;
      progress.counts.updated += result.updated;
      newBookIds.push(...result.newBookIds);
      thumbnailIds.push(...result.thumbnailNeeded);
    });
    pending.length = 0;
  };

  for await (const entry of walk(directoryPath)) {
    const { itemPath, isDirectory, isFile, isZip } = bookEntryAt(entry);

    if (isPathTooLong(itemPath)) {
      console.warn(`[Main] 윈도우 경로 길이 제한을 넘어 건너뛰기: ${itemPath}`);
      continue;
    }

    try {
      if (!isDirectory && !isZip) continue;

      progress.counts.processed++;
      progress.setCurrentFile(path.basename(itemPath));

      // stat에 실패하면 캐시와 비교하지 않고 다시 읽는다. (mtime은 null로 저장됨)
      const stat = await statOrNull(itemPath);
      const cached = scanCache.get(itemPath);
      if (
        stat &&
        cached &&
        (await isUnchanged(itemPath, isZip, stat, cached))
      ) {
        foundPaths.add(itemPath);
        progress.report("scanning");
        continue;
      }

      const scanned = await readBookFromDisk(itemPath, {
        isDirectory,
        isFile,
        name: path.basename(itemPath),
        file_mtime: stat?.mtimeMs,
        // 폴더의 파일 크기는 의미가 없으므로 ZIP일 때만 저장
        file_size: isZip ? stat?.size : undefined,
      });
      if (!scanned) continue;

      pending.push(scanned);
      foundPaths.add(scanned.bookData.path);

      if (pending.length >= CHUNK_SIZE) {
        await savePending();
        progress.report("scanning");
        // 이벤트 루프에 양보하여 GC가 메모리를 정리할 기회 제공
        await new Promise<void>((resolve) => setImmediate(() => resolve()));
      }
    } catch (fileProcessError) {
      console.error(`[Main] 파일 처리 오류 ${itemPath}:`, fileProcessError);
    }
  }

  if (pending.length > 0) await savePending();

  return { foundPaths, newBookIds, thumbnailIds };
}
