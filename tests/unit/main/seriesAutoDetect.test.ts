import type { Knex } from "knex";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => "/mock/userData", getAppPath: () => "" },
  ipcMain: { handle: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: {},
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../../../src/main/main.js", () => ({
  console: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock("../../../src/main/handlers/configHandler.js", () => ({
  store: { get: (_key: string, fallback: unknown) => fallback },
}));

const broadcast = vi.fn();
vi.mock("../../../src/main/utils/broadcast.js", () => ({
  broadcast: (...args: unknown[]) => broadcast(...args),
  sendTo: vi.fn(),
}));

const dbRef: { current: Knex | null } = { current: null };
vi.mock("../../../src/main/db/index.js", () => ({
  get default() {
    return dbRef.current!;
  },
}));

import {
  createTestDb,
  linkBookArtist,
  seedArtist,
  seedBook,
  truncateAll,
} from "../../../src/main/db/test-utils.js";

type Handler =
  typeof import("../../../src/main/handlers/seriesCollectionHandler.js");

let db: Knex;
let handler: Handler;
let artistId: number;

const addBook = async (title: string, overrides = {}) => {
  const book = await seedBook(db, { title, ...overrides });
  await linkBookArtist(db, book.id as number, artistId);
  return book.id as number;
};

const seriesOf = async (bookId: number) => {
  const row = await db("Book")
    .select("series_collection_id", "series_order_index")
    .where("id", bookId)
    .first();
  return row as {
    series_collection_id: number | null;
    series_order_index: number | null;
  };
};

describe("handleAutoDetectSeriesForBook", () => {
  beforeAll(async () => {
    db = await createTestDb();
    dbRef.current = db;
  });

  afterAll(async () => {
    await db.destroy();
  });

  beforeEach(async () => {
    await truncateAll(db);
    await db("SeriesCollection").del();
    broadcast.mockClear();
    // 접두사 인덱스는 모듈 전역이라 테스트마다 새 모듈로 시작한다
    vi.resetModules();
    handler =
      await import("../../../src/main/handlers/seriesCollectionHandler.js");
    artistId = (await seedArtist(db, "작가 A")).id as number;
  });

  describe("인덱스가 없을 때", () => {
    it("제목이 이어지는 미할당 책들을 새 시리즈로 묶는다", async () => {
      const first = await addBook("증분 시리즈 1");
      const second = await addBook("증분 시리즈 2");

      const result = await handler.handleAutoDetectSeriesForBook(second);

      expect(result).toEqual({
        success: true,
        matched: true,
        action: "new_series",
      });
      const collections = await db("SeriesCollection");
      expect(collections).toHaveLength(1);
      expect(collections[0]).toMatchObject({
        name: "증분 시리즈",
        is_auto_generated: 1,
        is_manually_edited: 0,
      });
      const a = await seriesOf(first);
      const b = await seriesOf(second);
      expect(a.series_collection_id).toBe(collections[0].id);
      expect(b.series_collection_id).toBe(collections[0].id);
      expect([a.series_order_index, b.series_order_index]).toEqual([1, 2]);
      expect(broadcast).toHaveBeenCalledWith("series-collections-updated");
    });

    // 폴백 경로는 시리즈 이름을 책 제목 전체와 비교한다
    it("제목과 이름이 같은 자동 생성 시리즈가 있으면 맨 뒤에 넣는다", async () => {
      const [seriesId] = await db("SeriesCollection").insert({
        name: "단편 모음",
        is_auto_generated: true,
        is_manually_edited: false,
      });
      await addBook("다른 책", {
        series_collection_id: seriesId,
        series_order_index: 4,
      });
      const third = await addBook("단편 모음");

      const result = await handler.handleAutoDetectSeriesForBook(third);

      expect(result).toEqual({
        success: true,
        matched: true,
        action: "added_to_existing",
      });
      expect(await seriesOf(third)).toEqual({
        series_collection_id: seriesId,
        series_order_index: 5,
      });
      expect(broadcast).toHaveBeenCalledWith("series-collections-updated");
    });

    it("손으로 편집한 시리즈에는 넣지 않는다", async () => {
      await db("SeriesCollection").insert({
        name: "단편 모음",
        is_auto_generated: true,
        is_manually_edited: true,
      });
      const third = await addBook("단편 모음");

      const result = await handler.handleAutoDetectSeriesForBook(third);

      expect(result).toEqual({ success: true, matched: false });
      expect((await seriesOf(third)).series_collection_id).toBeNull();
    });

    it("이미 시리즈에 속한 책은 건드리지 않는다", async () => {
      const [seriesId] = await db("SeriesCollection").insert({ name: "기존" });
      const book = await addBook("증분 시리즈 1", {
        series_collection_id: seriesId,
        series_order_index: 1,
      });
      await addBook("증분 시리즈 2");

      const result = await handler.handleAutoDetectSeriesForBook(book);

      expect(result).toEqual({ success: true, matched: false });
      expect(await db("SeriesCollection")).toHaveLength(1);
      expect(broadcast).not.toHaveBeenCalled();
    });

    it("짝이 없는 책은 묶지 않는다", async () => {
      const lone = await addBook("Standalone Book");
      await addBook("전혀 다른 제목");

      const result = await handler.handleAutoDetectSeriesForBook(lone);

      expect(result).toEqual({ success: true, matched: false });
      expect(await db("SeriesCollection")).toHaveLength(0);
    });
  });

  describe("인덱스가 있을 때", () => {
    it("새 시리즈를 만든 뒤 다음 책은 그 시리즈에 이어 붙인다", async () => {
      const first = await addBook("증분 시리즈 1");
      await handler.rebuildPrefixIndex();

      const second = await addBook("증분 시리즈 2");
      expect(await handler.handleAutoDetectSeriesForBook(second)).toEqual({
        success: true,
        matched: true,
        action: "new_series",
      });
      const seriesId = (await seriesOf(first)).series_collection_id;
      expect(seriesId).not.toBeNull();
      expect((await seriesOf(second)).series_collection_id).toBe(seriesId);

      const third = await addBook("증분 시리즈 3");
      expect(await handler.handleAutoDetectSeriesForBook(third)).toEqual({
        success: true,
        matched: true,
        action: "added_to_existing",
      });
      expect(await seriesOf(third)).toEqual({
        series_collection_id: seriesId,
        series_order_index: 3,
      });
      expect(await db("SeriesCollection")).toHaveLength(1);
      expect(broadcast).toHaveBeenCalledTimes(2);
    });

    it("인덱스에 짝이 없으면 묶지 않는다", async () => {
      await addBook("전혀 다른 제목");
      await handler.rebuildPrefixIndex();

      const lone = await addBook("Standalone Book");
      const result = await handler.handleAutoDetectSeriesForBook(lone);

      expect(result).toEqual({ success: true, matched: false });
      expect(await db("SeriesCollection")).toHaveLength(0);
      expect(broadcast).not.toHaveBeenCalled();
    });
  });

  describe("handleAddBookToSeries", () => {
    it("순서를 주지 않으면 맨 뒤에 넣고 수동 편집으로 표시한다", async () => {
      const [seriesId] = await db("SeriesCollection").insert({
        name: "수동",
        is_manually_edited: false,
      });
      await addBook("A 1", {
        series_collection_id: seriesId,
        series_order_index: 2,
      });
      const book = await addBook("A 2");

      await handler.handleAddBookToSeries(book, seriesId);

      expect(await seriesOf(book)).toEqual({
        series_collection_id: seriesId,
        series_order_index: 3,
      });
      const series = await db("SeriesCollection").where("id", seriesId).first();
      expect(series.is_manually_edited).toBe(1);
    });
  });
});
