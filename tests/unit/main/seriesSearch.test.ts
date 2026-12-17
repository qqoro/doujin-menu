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
  linkBookCharacter,
  linkBookGroup,
  linkBookTag,
  seedArtist,
  seedBook,
  seedCharacter,
  seedGroup,
  seedTag,
  truncateAll,
} from "../../../src/main/db/test-utils.js";
import { handleGetSeriesCollections } from "../../../src/main/handlers/seriesCollectionHandler.js";

let db: Knex;

const seedCollection = async (
  name: string,
  overrides: Record<string, unknown> = {},
) => {
  const [id] = await db("SeriesCollection").insert({
    name,
    is_auto_generated: true,
    is_manually_edited: false,
    match_grade: "certain",
    ...overrides,
  });
  return id as number;
};

const addBook = async (
  seriesId: number | null,
  overrides: Record<string, unknown> = {},
) =>
  seedBook(db, {
    series_collection_id: seriesId,
    series_order_index: 1,
    ...overrides,
  });

const search = async (
  searchQuery: string,
  extra: Parameters<typeof handleGetSeriesCollections>[0] = {},
) => {
  const result = await handleGetSeriesCollections({ searchQuery, ...extra });
  if (!result.success || !result.data) throw new Error("조회 실패");
  return {
    names: result.data.collections.map((c: { name: string }) => c.name).sort(),
    totalCount: result.data.pagination.totalCount,
  };
};

describe("시리즈 검색", () => {
  beforeAll(async () => {
    db = await createTestDb();
    dbRef.current = db;
  });

  beforeEach(async () => {
    await truncateAll(db);
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("등급순은 수동, 확실, 보통, 느슨 순서다", async () => {
    await seedCollection("느슨", { match_grade: "loose" });
    await seedCollection("확실", { match_grade: "certain" });
    await seedCollection("고친 것", {
      match_grade: "loose",
      is_manually_edited: true,
    });
    await seedCollection("보통", { match_grade: "likely" });

    const result = await handleGetSeriesCollections({
      sortBy: "match_grade",
      sortOrder: "desc",
    });
    expect(
      result.data?.collections.map((c: { name: string }) => c.name),
    ).toEqual(["고친 것", "확실", "보통", "느슨"]);
  });

  it("group:으로 그 그룹의 책이 든 시리즈를 찾는다", async () => {
    const circle = await seedGroup(db, "circle");
    const a = await seedCollection("A 시리즈");
    await seedCollection("B 시리즈");
    const book = await addBook(a);
    await linkBookGroup(db, book.id, circle.id);

    expect((await search("group:circle")).names).toEqual(["A 시리즈"]);
  });

  it("라이브러리 검색의 다른 접두어도 같은 방식으로 받는다", async () => {
    const hero = await seedCharacter(db, "hero");
    const a = await seedCollection("A 시리즈");
    const b = await seedCollection("B 시리즈");
    const bookA = await addBook(a, {
      hitomi_id: "1234",
      language_name_english: "korean",
    });
    await linkBookCharacter(db, bookA.id, hero.id);
    await addBook(b, { hitomi_id: "5678" });

    expect((await search("character:hero")).names).toEqual(["A 시리즈"]);
    expect((await search("id:5678")).names).toEqual(["B 시리즈"]);
    expect((await search("language:korean")).names).toEqual(["A 시리즈"]);
  });

  it("접두어 없는 낱말은 책 제목이 아니라 시리즈 이름에서 찾는다", async () => {
    const a = await seedCollection("러브 시리즈");
    const b = await seedCollection("다른 시리즈");
    await addBook(a, { title: "평범한 제목" });
    await addBook(b, { title: "러브 들어간 제목" });

    expect((await search("러브")).names).toEqual(["러브 시리즈"]);
  });

  it("조건마다 소속 책 중 한 권만 맞으면 된다", async () => {
    const artist = await seedArtist(db, "kim");
    const tag = await seedTag(db, "romance");
    const a = await seedCollection("A 시리즈");
    const first = await addBook(a);
    const second = await addBook(a, { series_order_index: 2 });
    await linkBookArtist(db, first.id, artist.id);
    await linkBookTag(db, second.id, tag.id);

    expect((await search("artist:kim tag:romance")).names).toEqual([
      "A 시리즈",
    ]);
  });

  it("제외 조건에 맞는 책이 한 권이라도 있으면 시리즈를 뺀다", async () => {
    const tag = await seedTag(db, "ntr");
    const a = await seedCollection("A 시리즈");
    await seedCollection("B 시리즈");
    await addBook(a);
    const tagged = await addBook(a, { series_order_index: 2 });
    await linkBookTag(db, tagged.id, tag.id);

    expect((await search("-tag:ntr")).names).toEqual(["B 시리즈"]);
  });

  it("총 개수는 검색과 필터를 모두 반영한다", async () => {
    const circle = await seedGroup(db, "circle");
    const auto = await seedCollection("자동 시리즈");
    const manual = await seedCollection("수동 시리즈", {
      is_auto_generated: false,
      is_manually_edited: true,
    });
    for (const seriesId of [auto, manual]) {
      const book = await addBook(seriesId);
      await linkBookGroup(db, book.id, circle.id);
    }

    expect(await search("group:circle", { filterType: "manual" })).toEqual({
      names: ["수동 시리즈"],
      totalCount: 1,
    });
    expect(await search("시리즈", { filterType: "auto" })).toEqual({
      names: ["자동 시리즈"],
      totalCount: 1,
    });
  });
});
