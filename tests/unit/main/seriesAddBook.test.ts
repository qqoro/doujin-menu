import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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
} from "../../../src/main/db/test-utils.js";
import { handleAddBookToSeries } from "../../../src/main/handlers/seriesCollectionHandler.js";

let db: Knex;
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

describe("handleAddBookToSeries", () => {
  beforeAll(async () => {
    db = await createTestDb();
    dbRef.current = db;
    artistId = (await seedArtist(db, "작가 A")).id as number;
  });

  afterAll(async () => {
    await db.destroy();
  });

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

    await handleAddBookToSeries(book, seriesId);

    expect(await seriesOf(book)).toEqual({
      series_collection_id: seriesId,
      series_order_index: 3,
    });
    const series = await db("SeriesCollection").where("id", seriesId).first();
    expect(series.is_manually_edited).toBe(1);
  });
});
