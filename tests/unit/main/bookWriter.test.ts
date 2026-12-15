import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Knex } from "knex";
import fs from "fs/promises";
import os from "os";
import path from "path";
import type { Book } from "../../../src/main/db/types.js";
import {
  writeScannedBook,
  type ScannedBook,
} from "../../../src/main/services/bookScan/bookWriter.js";
import {
  createTestDb,
  seedBook,
  truncateAll,
} from "../../../src/main/db/test-utils.js";

let db: Knex;

function scanned(
  bookData: Partial<Book>,
  infoMetadata: ScannedBook["infoMetadata"] = {},
): ScannedBook {
  return {
    bookData: {
      title: "제목",
      path: "/library/book",
      page_count: 10,
      ...bookData,
    } as Book,
    infoMetadata,
  };
}

const namesOf = async (link: string, table: string, fk: string, id: number) =>
  (
    await db(link)
      .join(table, `${table}.id`, `${link}.${fk}`)
      .where("book_id", id)
      .orderBy(`${table}.name`)
      .pluck(`${table}.name`)
  ).join(",");

describe("writeScannedBook", () => {
  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.destroy();
  });

  beforeEach(async () => {
    await truncateAll(db);
  });

  it("새 책을 넣고 작가·태그·그룹·캐릭터·시리즈를 연결한다", async () => {
    const result = await db.transaction((trx) =>
      writeScannedBook(
        trx,
        scanned(
          { hitomi_id: "123", type: "N/A", file_mtime: 5, file_size: 7 },
          {
            artists: [{ name: "a1" }, { name: "N/A" }],
            groups: [{ name: "g1" }],
            characters: [{ name: "c1" }],
            tags: [{ name: "t1" }, { name: "t2" }],
            series: [{ name: "s1" }, { name: "s2" }],
          },
        ),
        undefined,
      ),
    );

    expect(result.created).toBe(true);
    expect(result.needsThumbnail).toBe(true);

    const row = await db("Book").where("id", result.bookId).first();
    expect(row).toMatchObject({
      title: "제목",
      path: "/library/book",
      page_count: 10,
      hitomi_id: "123",
      type: null,
      file_mtime: 5,
      file_size: 7,
      info_mtime: null,
    });
    const id = result.bookId;
    expect(await namesOf("BookArtist", "Artist", "artist_id", id)).toBe("a1");
    expect(await namesOf("BookGroup", "Group", "group_id", id)).toBe("g1");
    expect(
      await namesOf("BookCharacter", "Character", "character_id", id),
    ).toBe("c1");
    expect(await namesOf("BookTag", "Tag", "tag_id", id)).toBe("t1,t2");
    expect(await namesOf("BookSeries", "Series", "series_id", id)).toBe("s1");
  });

  it("이미 있는 책은 값을 고치고 연결을 새 내용으로 바꾼다", async () => {
    const first = await db.transaction((trx) =>
      writeScannedBook(
        trx,
        scanned({}, { tags: [{ name: "old" }], artists: [{ name: "a1" }] }),
        undefined,
      ),
    );
    await db("Book").where("id", first.bookId).update({ is_favorite: true });

    const second = await db.transaction((trx) =>
      writeScannedBook(
        trx,
        scanned(
          { title: "새 제목", page_count: 20, info_mtime: 99 },
          { tags: [{ name: "new" }] },
        ),
        { id: first.bookId, cover_path: null },
      ),
    );

    expect(second).toMatchObject({ bookId: first.bookId, created: false });
    const row = await db("Book").where("id", first.bookId).first();
    expect(row).toMatchObject({
      title: "새 제목",
      page_count: 20,
      info_mtime: 99,
      is_favorite: 1,
    });
    expect(await db("Book").count("* as n").first()).toEqual({ n: 1 });
    const id = first.bookId;
    expect(await namesOf("BookTag", "Tag", "tag_id", id)).toBe("new");
    expect(await namesOf("BookArtist", "Artist", "artist_id", id)).toBe("");
  });

  it("같은 이름의 작가는 다시 만들지 않는다", async () => {
    await db.transaction(async (trx) => {
      await writeScannedBook(
        trx,
        scanned({ path: "/library/a" }, { artists: [{ name: "same" }] }),
        undefined,
      );
      await writeScannedBook(
        trx,
        scanned({ path: "/library/b" }, { artists: [{ name: "same" }] }),
        undefined,
      );
    });

    expect(await db("Artist").count("* as n").first()).toEqual({ n: 1 });
    expect(await db("BookArtist").count("* as n").first()).toEqual({ n: 2 });
  });

  it("표지 파일이 실제로 있으면 썸네일을 다시 만들지 않는다", async () => {
    const coverPath = path.join(os.tmpdir(), `book-writer-${Date.now()}.webp`);
    await fs.writeFile(coverPath, "x");
    const book = await seedBook(db, { path: "/library/book" });

    try {
      const kept = await db.transaction((trx) =>
        writeScannedBook(trx, scanned({}), {
          id: book.id as number,
          cover_path: coverPath,
        }),
      );
      expect(kept.needsThumbnail).toBe(false);
    } finally {
      await fs.unlink(coverPath);
    }

    const missing = await db.transaction((trx) =>
      writeScannedBook(trx, scanned({}), {
        id: book.id as number,
        cover_path: coverPath,
      }),
    );
    expect(missing.needsThumbnail).toBe(true);
  });
});
