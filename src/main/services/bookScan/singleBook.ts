import fs from "fs/promises";
import path from "path";
import db from "../../db/index.js";
import { generateThumbnailForBook } from "../../handlers/thumbnailHandler.js";
import { log as console } from "../../platform/index.js";
import { broadcast } from "../../utils/broadcast.js";
import { restoreArchivedBooks } from "../bookArchive/archive.js";
import { readBookFromDisk } from "./bookReader.js";
import { writeScannedBook } from "./bookWriter.js";
import { saveThumbnails } from "./thumbnailStage.js";

/**
 * 책 한 권을 읽어 저장한다.
 * @returns 처음 들어온 책이면 그 id, 이미 있던 책이거나 실패하면 null
 */
export async function scanFile(filePath: string): Promise<number | null> {
  let newBookId: number | null = null;
  try {
    const stats = await fs.stat(filePath);
    const processedBook = await readBookFromDisk(filePath, {
      isDirectory: stats.isDirectory(),
      isFile: stats.isFile(),
      name: path.basename(filePath),
      // '파일 수정 날짜' 정렬 및 증분 스캔 캐시용 (폴더 크기는 의미가 없어 제외)
      file_mtime: stats.mtimeMs,
      file_size: stats.isFile() ? stats.size : undefined,
      fingerprintFolder: true,
    });

    if (processedBook) {
      const written = await db.transaction(async (trx) => {
        const result = await writeScannedBook(
          trx,
          processedBook,
          await trx("Book").where("path", processedBook.bookData.path).first(),
        );
        const restored = result.created
          ? await restoreArchivedBooks(trx, [result.bookId])
          : [];
        return { ...result, restored: restored.length > 0 };
      });
      if (written.restored) broadcast("book-history-updated");

      if (written.created) newBookId = written.bookId;

      // 단일 파일 스캔 후 썸네일 생성 및 DB 업데이트
      if (written.needsThumbnail) {
        const result = await generateThumbnailForBook(written.bookId);
        if (result) await saveThumbnails([result]);
      }
    }

    broadcast("books-updated");
  } catch (error) {
    console.error(`[Main] 파일 스캔 오류 ${filePath}:`, error);
  }
  return newBookId;
}
