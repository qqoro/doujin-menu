import { log } from "../../platform/index.js";
import fs from "fs/promises";
import type { Knex } from "knex";
import type { Book } from "../../db/types.js";
import type { ParsedMetadata } from "../../parsers/infoTxtParser.js";

export interface ScannedBook {
  bookData: Book;
  infoMetadata: ParsedMetadata;
}

export interface ExistingBookRow {
  id: number;
  cover_path?: string | null;
}

export function cleanValue(value: string | null | undefined): string | null {
  if (value === "N/A" || value === undefined || value === null) {
    return null;
  }
  return value;
}

export const BOOK_RELATION_TABLES = [
  "BookArtist",
  "BookTag",
  "BookSeries",
  "BookGroup",
  "BookCharacter",
] as const;

const NAMED_RELATIONS = [
  { key: "artists", table: "Artist", link: "BookArtist", fk: "artist_id" },
  { key: "groups", table: "Group", link: "BookGroup", fk: "group_id" },
  {
    key: "characters",
    table: "Character",
    link: "BookCharacter",
    fk: "character_id",
  },
  { key: "tags", table: "Tag", link: "BookTag", fk: "tag_id" },
] as const;

async function linkByName(
  trx: Knex.Transaction,
  bookId: number,
  relation: { table: string; link: string; fk: string },
  name: string,
) {
  const found = await trx(relation.table).where("name", name).first();
  const relatedId = found
    ? found.id
    : (await trx(relation.table).insert({ name }))[0];
  await trx(relation.link).insert({
    book_id: bookId,
    [relation.fk]: relatedId,
  });
}

async function needsThumbnail(
  bookId: number,
  coverPath: string | null | undefined,
): Promise<boolean> {
  if (!coverPath) return true;
  try {
    await fs.access(coverPath);
    return false;
  } catch {
    log.warn(
      `[Main] 기존 썸네일 파일을 찾을 수 없어 재생성합니다: Book ID ${bookId}`,
    );
    return true;
  }
}

/**
 * 스캔으로 읽은 책 한 권을 저장하고 작가·태그 등의 연결을 새로 건다.
 * `existing`은 같은 경로로 이미 들어 있는 행이며, 없으면 새 책으로 넣는다.
 */
export async function writeScannedBook(
  trx: Knex.Transaction,
  { bookData, infoMetadata }: ScannedBook,
  existing: ExistingBookRow | undefined,
): Promise<{ bookId: number; created: boolean; needsThumbnail: boolean }> {
  const scannedColumns = {
    title: cleanValue(bookData.title),
    hitomi_id: cleanValue(bookData.hitomi_id),
    type: cleanValue(bookData.type),
    language_name_english: cleanValue(bookData.language_name_english),
    language_name_local: cleanValue(bookData.language_name_local),
    file_mtime: bookData.file_mtime ?? null,
    file_size: bookData.file_size ?? null,
    info_mtime: bookData.info_mtime ?? null,
    // 다시 읽었다는 것은 내용이 바뀌었을 수 있다는 뜻이라, 못 구했으면 비워서 다시 채우게 한다
    fingerprint: bookData.fingerprint ?? null,
  };

  let bookId: number;
  if (existing) {
    bookId = existing.id;
    await trx("Book")
      .where("id", bookId)
      .update({ ...scannedColumns, page_count: bookData.page_count });
    for (const table of BOOK_RELATION_TABLES) {
      await trx(table).where("book_id", bookId).del();
    }
  } else {
    const result = await trx("Book").insert({
      ...scannedColumns,
      path: bookData.path,
      page_count: bookData.page_count || 0,
      added_at: bookData.added_at,
    });
    bookId = result[0];
  }

  for (const relation of NAMED_RELATIONS) {
    const names = infoMetadata[relation.key] ?? [];
    for (const { name } of names) {
      const cleaned = cleanValue(name);
      if (cleaned) await linkByName(trx, bookId, relation, cleaned);
    }
  }

  // 시리즈는 첫 항목 하나만 연결한다
  const firstSeries = infoMetadata.series?.[0];
  if (firstSeries) {
    await linkByName(
      trx,
      bookId,
      { table: "Series", link: "BookSeries", fk: "series_id" },
      firstSeries.name,
    );
  }

  return {
    bookId,
    created: !existing,
    needsThumbnail: await needsThumbnail(bookId, existing?.cover_path),
  };
}
