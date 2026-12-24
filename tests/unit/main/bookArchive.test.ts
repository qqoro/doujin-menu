import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Knex } from "knex";
import { createTestDb, truncateAll } from "../../../src/main/db/test-utils.js";
import {
  archiveBooks,
  clearArchivedHistory,
  restoreArchivedBooks,
} from "../../../src/main/services/bookArchive/archive.js";

let db: Knex;
let bookIndex = 0;

async function addBook(overrides: Record<string, unknown> = {}) {
  const [id] = await db("Book").insert({
    title: "책",
    path: `C:\\lib\\book-${bookIndex++}.cbz`,
    page_count: 20,
    fingerprint: "a".repeat(32),
    added_at: "2026-12-25 00:00:00",
    ...overrides,
  });
  return id as number;
}

const READ = {
  current_page: 7,
  last_read_at: "2026-03-01 10:00:00",
  is_favorite: true,
  rating: 4,
  added_at: "2025-01-01 00:00:00",
};

async function addHistory(bookId: number, viewedAt: string[]) {
  await db("BookHistory").insert(
    viewedAt.map((viewed_at) => ({ book_id: bookId, viewed_at })),
  );
}

/** 스캔 정리와 같은 순서: 보관한 뒤 행을 지운다 */
async function archiveAndDelete(bookIds: number[]) {
  await db.transaction(async (trx) => {
    await archiveBooks(trx, bookIds);
    await trx("BookHistory").whereIn("book_id", bookIds).del();
    await trx("Book").whereIn("id", bookIds).del();
  });
}

const restore = (bookIds: number[]) =>
  db.transaction((trx) => restoreArchivedBooks(trx, bookIds));

const bookOf = (id: number) => db("Book").where("id", id).first();

async function addManualSeries(): Promise<number> {
  const [id] = await db("SeriesCollection").insert({
    name: "손으로 묶은 시리즈",
    is_auto_generated: false,
    is_manually_edited: true,
  });
  return id as number;
}

describe("사라진 책의 기록 보관과 복원", () => {
  beforeAll(async () => {
    db = await createTestDb();
  });

  beforeEach(async () => {
    await truncateAll(db);
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("읽은 책이 사라졌다가 다른 경로로 돌아오면 기록을 돌려받는다", async () => {
    const gone = await addBook(READ);
    await addHistory(gone, ["2026-02-01 09:00:00", "2026-03-01 10:00:00"]);
    await archiveAndDelete([gone]);
    expect(await db("BookArchive")).toHaveLength(1);

    const back = await addBook({ path: "D:\\다른 곳\\이름 바꿈.cbz" });
    expect(await restore([back])).toEqual([back]);

    const book = await bookOf(back);
    expect(book.current_page).toBe(7);
    expect(book.last_read_at).toBe("2026-03-01 10:00:00");
    expect(book.is_favorite).toBeTruthy();
    expect(book.rating).toBe(4);
    expect(book.added_at).toBe("2025-01-01 00:00:00");
    expect(
      await db("BookHistory").where("book_id", back).pluck("viewed_at"),
    ).toEqual(["2026-02-01 09:00:00", "2026-03-01 10:00:00"]);
  });

  it("돌려준 보관 기록은 지워서 두 번 쓰이지 않는다", async () => {
    await archiveAndDelete([await addBook(READ)]);
    const first = await addBook();
    const second = await addBook();

    expect(await restore([first, second])).toEqual([first]);
    expect(await db("BookArchive")).toHaveLength(0);
    expect(await db("BookArchiveHistory")).toHaveLength(0);
    expect((await bookOf(second)).rating).toBe(0);
  });

  it("손댄 적 없는 책은 보관하지 않는다", async () => {
    await archiveAndDelete([await addBook()]);

    expect(await db("BookArchive")).toHaveLength(0);
  });

  it("즐겨찾기, 별점, 열람 기록 중 하나만 있어도 보관한다", async () => {
    const withHistory = await addBook({ fingerprint: "c".repeat(32) });
    await addHistory(withHistory, ["2026-02-01 09:00:00"]);
    await archiveAndDelete([
      await addBook({ is_favorite: true }),
      await addBook({ rating: 1, fingerprint: "b".repeat(32) }),
      withHistory,
    ]);

    expect(await db("BookArchive")).toHaveLength(3);
  });

  it("지문이 없는 책은 보관하지 않는다", async () => {
    await archiveAndDelete([await addBook({ ...READ, fingerprint: null })]);

    expect(await db("BookArchive")).toHaveLength(0);
  });

  it("지문이 다른 책에는 돌려주지 않는다", async () => {
    await archiveAndDelete([await addBook(READ)]);
    const other = await addBook({ fingerprint: "b".repeat(32) });

    expect(await restore([other])).toEqual([]);
    expect(await db("BookArchive")).toHaveLength(1);
  });

  it("이미 손댄 책에는 덮어쓰지 않는다", async () => {
    await archiveAndDelete([await addBook(READ)]);
    const mine = await addBook({ rating: 2 });

    expect(await restore([mine])).toEqual([]);
    expect((await bookOf(mine)).rating).toBe(2);
    expect(await db("BookArchive")).toHaveLength(1);
  });

  it("같은 지문의 보관 기록이 둘이면 가장 최근에 읽은 쪽을 돌려준다", async () => {
    await archiveAndDelete([
      await addBook({
        ...READ,
        rating: 1,
        last_read_at: "2026-01-01 00:00:00",
      }),
    ]);
    await archiveAndDelete([
      await addBook({
        ...READ,
        rating: 5,
        last_read_at: "2026-06-01 00:00:00",
      }),
    ]);
    const back = await addBook();

    await restore([back]);

    expect((await bookOf(back)).rating).toBe(5);
    expect(await db("BookArchive").pluck("rating")).toEqual([1]);
  });

  describe("같은 책이 라이브러리에 남아 있을 때", () => {
    it("손대지 않은 책이면 보관하지 않고 그 책에 바로 넘긴다", async () => {
      const gone = await addBook(READ);
      await addHistory(gone, ["2026-03-01 10:00:00"]);
      const copy = await addBook();

      await archiveAndDelete([gone]);

      expect(await db("BookArchive")).toHaveLength(0);
      const book = await bookOf(copy);
      expect(book.current_page).toBe(7);
      expect(book.rating).toBe(4);
      expect(book.added_at).toBe("2025-01-01 00:00:00");
      expect(await db("BookHistory").where("book_id", copy)).toHaveLength(1);
    });

    it("이미 자기 기록이 있는 책이면 건드리지 않고 보관한다", async () => {
      const gone = await addBook(READ);
      const copy = await addBook({ rating: 2 });

      await archiveAndDelete([gone]);

      expect((await bookOf(copy)).rating).toBe(2);
      expect(await db("BookArchive")).toHaveLength(1);
    });

    it("함께 사라지는 책에는 넘기지 않는다", async () => {
      const gone = await addBook(READ);
      const alsoGone = await addBook();

      await archiveAndDelete([gone, alsoGone]);

      expect(await db("BookArchive")).toHaveLength(1);
    });
  });

  describe("hitomi id로 잇기", () => {
    it("지문이 달라도 hitomi id가 같은 보관 기록이 하나면 돌려준다", async () => {
      await archiveAndDelete([await addBook({ ...READ, hitomi_id: "123" })]);
      const again = await addBook({
        fingerprint: "b".repeat(32),
        hitomi_id: "123",
      });

      expect(await restore([again])).toEqual([again]);
      expect((await bookOf(again)).rating).toBe(4);
    });

    it("페이지 수가 줄었으면 읽던 페이지를 범위 안으로 맞춘다", async () => {
      await archiveAndDelete([await addBook({ ...READ, hitomi_id: "123" })]);
      const again = await addBook({
        fingerprint: "b".repeat(32),
        hitomi_id: "123",
        page_count: 5,
      });

      await restore([again]);

      expect((await bookOf(again)).current_page).toBe(5);
    });

    it("후보가 둘이면 잇지 않는다", async () => {
      await archiveAndDelete([await addBook({ ...READ, hitomi_id: "123" })]);
      await archiveAndDelete([
        await addBook({
          ...READ,
          hitomi_id: "123",
          fingerprint: "c".repeat(32),
        }),
      ]);
      const again = await addBook({
        fingerprint: "b".repeat(32),
        hitomi_id: "123",
      });

      expect(await restore([again])).toEqual([]);
    });
  });

  describe("시리즈 소속", () => {
    it("수동 시리즈 소속은 그 시리즈가 남아 있으면 되살린다", async () => {
      const seriesId = await addManualSeries();
      await archiveAndDelete([
        await addBook({
          ...READ,
          series_collection_id: seriesId,
          series_order_index: 3,
        }),
      ]);
      const back = await addBook();

      await restore([back]);

      const book = await bookOf(back);
      expect(book.series_collection_id).toBe(seriesId);
      expect(book.series_order_index).toBe(3);
    });

    it("그사이 시리즈가 지워졌으면 소속 없이 돌아온다", async () => {
      const seriesId = await addManualSeries();
      await archiveAndDelete([
        await addBook({ ...READ, series_collection_id: seriesId }),
      ]);
      await db("SeriesCollection").where("id", seriesId).del();
      const back = await addBook();

      await restore([back]);

      const book = await bookOf(back);
      expect(book.series_collection_id).toBeNull();
      expect(book.rating).toBe(4);
    });

    it("자동 시리즈 소속은 보관하지 않는다", async () => {
      const [autoId] = await db("SeriesCollection").insert({
        name: "자동 시리즈",
        is_auto_generated: true,
        is_manually_edited: false,
      });
      await archiveAndDelete([
        await addBook({ ...READ, series_collection_id: autoId }),
      ]);

      expect(await db("BookArchive").pluck("series_collection_id")).toEqual([
        null,
      ]);
    });
  });

  it("열람 기록 전체 삭제는 보관된 열람 기록도 지우고, 남길 것이 없는 보관 기록은 없앤다", async () => {
    const onlyHistory = await addBook({
      last_read_at: "2026-03-01 10:00:00",
      fingerprint: "b".repeat(32),
    });
    await addHistory(onlyHistory, ["2026-03-01 10:00:00"]);
    const favorite = await addBook(READ);
    await addHistory(favorite, ["2026-03-01 10:00:00"]);
    await archiveAndDelete([onlyHistory]);
    await archiveAndDelete([favorite]);

    await db.transaction((trx) => clearArchivedHistory(trx));

    expect(await db("BookArchiveHistory")).toHaveLength(0);
    const left = await db("BookArchive");
    expect(left).toHaveLength(1);
    expect(left[0].rating).toBe(4);
    expect(left[0].last_read_at).toBeNull();
  });
});
