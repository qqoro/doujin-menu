import fs from "fs/promises";
import db from "../../db/index.js";
import { log as console } from "../../platform/index.js";
import { whereUnderPath } from "../../utils/libraryPath.js";
import { archiveBooks } from "../bookArchive/archive.js";
import { fileMtimeOrNull, sidecarPathFor } from "../bookInfo/infoFile.js";
import { pairRelocatedBooks, type RelinkPair } from "../bookRelink/pairing.js";
import { BOOK_RELATION_TABLES } from "./bookWriter.js";
import { isLibraryRootReady, markBooksOfflineUnderPath } from "./offline.js";
import { scanFile } from "./singleBook.js";

/**
 * 이름이 바뀐 책을 옛 행에 다시 연결한다.
 *
 * 그냥 두면 새 경로는 새 책으로 들어가고 옛 행은 지워져, 즐겨찾기·별점·읽던
 * 페이지·열람 기록·시리즈 소속이 함께 사라진다. 그것들이 모두 옛 id에 묶여 있으니
 * 옛 행의 경로를 바꾸고 방금 만든 새 행을 지운다.
 */
export async function relinkMovedBooks(
  directoryPath: string,
  foundPaths: Set<string>,
  addedIds: number[],
): Promise<RelinkPair[]> {
  if (addedIds.length === 0) return [];
  // 루트가 도중에 끊기면 모든 책이 사라진 것으로 보이므로 짝짓지 않는다
  if (!(await isLibraryRootReady(directoryPath))) return [];

  const rows = await db("Book")
    .select(
      "id",
      "path",
      "page_count",
      "file_mtime",
      "file_size",
      "hitomi_id",
      "fingerprint",
    )
    .where(whereUnderPath("path", directoryPath));
  const addedIdSet = new Set(addedIds);
  const missing = rows.filter((row) => !foundPaths.has(row.path));
  if (missing.length === 0) return [];
  const added = rows.filter((row) => addedIdSet.has(row.id));

  const pairs = pairRelocatedBooks(missing, added);
  if (pairs.length === 0) return [];

  await db.transaction(async (trx) => {
    for (const pair of pairs) {
      for (const table of BOOK_RELATION_TABLES) {
        await trx(table).where("book_id", pair.addedId).del();
      }
      // 경로가 유니크라 새 행을 먼저 지워야 옛 행이 그 경로를 받을 수 있다
      await trx("Book").where("id", pair.addedId).del();
      await trx("Book")
        .where("id", pair.missingId)
        .update({ path: pair.newPath });
    }
  });

  for (const pair of pairs) {
    await moveSidecar(pair.oldPath, pair.newPath);
    // 제목(폴더명일 때)·옆 파일 내용·캐시 키를 새 경로 기준으로 다시 읽는다
    await scanFile(pair.newPath);
    console.log(
      `[Main] 이름이 바뀐 책 다시 연결: ${pair.oldPath} → ${pair.newPath}`,
    );
  }
  return pairs;
}

/**
 * 옆 파일은 책 이름을 따라가야 한다. 압축 책은 옆 파일이 압축 안의 info.txt를
 * 이기므로, 옛 이름에 남겨 두면 정보 수정으로 고친 내용이 조용히 되돌아간다.
 */
async function moveSidecar(oldPath: string, newPath: string) {
  const target = sidecarPathFor(newPath);
  if ((await fileMtimeOrNull(target)) !== null) return;
  try {
    await fs.rename(sidecarPathFor(oldPath), target);
  } catch {
    // 옛 옆 파일이 없으면 옮길 것도 없다
  }
}

// 스캔에서 발견되지 않은 책 정리.
// 스캔 도중 외장하드가 분리된 경우를 대비해 삭제 직전에 루트 접근을 재확인하고,
// 접근 불가 시 삭제 대신 오프라인 마킹한다.
export async function cleanupMissingBooks(
  directoryPath: string,
  foundPaths: Set<string>,
): Promise<{ deleted: number; offline: boolean }> {
  if (!(await isLibraryRootReady(directoryPath))) {
    await markBooksOfflineUnderPath(directoryPath);
    console.warn(
      `[Main] 삭제 직전 폴더에 접근할 수 없거나 비어 있음: ${directoryPath} — 삭제를 건너뛰고 오프라인으로 표시`,
    );
    return { deleted: 0, offline: true };
  }

  let deletedCount = 0;
  await db.transaction(async (trx) => {
    const existingBooksInDb = await trx("Book")
      .select("id", "path", "cover_path")
      .where(whereUnderPath("path", directoryPath));

    const booksToDelete = existingBooksInDb.filter(
      (book) => !foundPaths.has(book.path),
    );

    await archiveBooks(
      trx,
      booksToDelete.map((book) => book.id),
    );

    for (const book of booksToDelete) {
      await trx("BookArtist").where("book_id", book.id).del();
      await trx("BookTag").where("book_id", book.id).del();
      await trx("BookSeries").where("book_id", book.id).del();
      await trx("BookGroup").where("book_id", book.id).del();
      await trx("BookCharacter").where("book_id", book.id).del();
      await trx("BookHistory").where("book_id", book.id).del();
      await trx("Book").where("id", book.id).del();
      deletedCount++;

      if (book.cover_path) {
        try {
          await fs.unlink(book.cover_path);
        } catch (e) {
          console.error(`[Main] 썸네일 파일 삭제 실패 ${book.cover_path}:`, e);
        }
      }
    }
  });
  return { deleted: deletedCount, offline: false };
}
