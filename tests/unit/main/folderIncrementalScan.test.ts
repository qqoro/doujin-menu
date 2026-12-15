import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Knex } from "knex";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { createTestDb, truncateAll } from "../../../src/main/db/test-utils.js";

vi.mock("electron", () => ({
  app: { getPath: () => "/mock/userData", getAppPath: () => "" },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  dialog: {},
  shell: {},
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock("../../../src/main/main.js", () => ({
  console: {
    log: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock("../../../src/main/handlers/thumbnailHandler.js", () => ({
  generateThumbnailForBook: vi.fn(async () => null),
  handleGenerateThumbnail: vi.fn(async () => null),
}));

vi.mock("../../../src/main/handlers/seriesCollectionHandler.js", () => ({
  getPrefixIndex: vi.fn(() => ({})),
  rebuildPrefixIndex: vi.fn(async () => undefined),
  handleAutoDetectSeriesForBook: vi.fn(async () => ({ matched: false })),
}));

const dbRef: { current: Knex | null } = { current: null };
vi.mock("../../../src/main/db/index.js", () => ({
  get default() {
    return dbRef.current!;
  },
}));

import { scanDirectory } from "../../../src/main/services/bookScan/libraryScan.js";
import { isFolderUnchanged } from "../../../src/main/services/bookScan/scanCache.js";
import { formatInfoContent } from "../../../src/main/parsers/infoTxtFormat.js";

const info = (title: string) =>
  formatInfoContent({
    hitomi_id: "",
    title,
    artists: [],
    groups: [],
    type: "manga",
    series: [],
    characters: [],
    tags: [],
    language: "korean",
  });

// 밀리초 아래 자릿수가 없는 값이라 utimes로 되돌려도 저장된 값과 정확히 같다
const FIXED_TIME = new Date("2026-01-01T00:00:00Z");

let db: Knex;
let tempRoot: string;
let caseIndex = 0;

/** 폴더 시각을 고정한 책 하나를 만들고 첫 스캔까지 마친다 */
async function scannedFolderBook(innerInfo?: string) {
  const lib = path.join(tempRoot, `lib-${caseIndex++}`);
  const book = path.join(lib, "책");
  await fs.mkdir(book, { recursive: true });
  await fs.writeFile(path.join(book, "001.jpg"), "fake-image-bytes");
  if (innerInfo) await fs.writeFile(path.join(book, "info.txt"), innerInfo);
  await fs.utimes(book, FIXED_TIME, FIXED_TIME);
  await scanDirectory(lib);
  // 다시 읽었는지 가려내는 표식. 다시 읽으면 덮어써진다
  await db("Book").where("path", book).update({ title: "표식" });
  return { lib, book };
}

/** FAT32/exFAT처럼 안의 파일이 바뀌어도 폴더 시각이 그대로인 상황 */
const keepFolderTime = (book: string) =>
  fs.utimes(book, FIXED_TIME, FIXED_TIME);

const titleOf = async (book: string) =>
  (await db("Book").where("path", book).first()).title;

describe("폴더 책 증분 스캔", () => {
  beforeAll(async () => {
    db = await createTestDb();
    dbRef.current = db;
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "folder-incremental-"));
  });

  beforeEach(async () => {
    await truncateAll(db);
  });

  afterAll(async () => {
    await db.destroy();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("바뀐 게 없으면 다시 읽지 않고 업데이트로 세지 않는다", async () => {
    const { lib, book } = await scannedFolderBook(info("원래 제목"));

    const result = await scanDirectory(lib);

    expect(result.updated).toBe(0);
    expect(await titleOf(book)).toBe("표식");
  });

  it("폴더 시각이 그대로여도 이미지가 늘면 다시 읽는다", async () => {
    const { lib, book } = await scannedFolderBook();
    await fs.writeFile(path.join(book, "002.jpg"), "more-bytes");
    await keepFolderTime(book);

    const result = await scanDirectory(lib);

    expect(result.updated).toBe(1);
    expect((await db("Book").where("path", book).first()).page_count).toBe(2);
  });

  it("뷰어가 읽는 gif·bmp도 페이지 수에 센다", async () => {
    const lib = path.join(tempRoot, `lib-${caseIndex++}`);
    const book = path.join(lib, "책");
    await fs.mkdir(book, { recursive: true });
    await fs.writeFile(path.join(book, "001.jpg"), "fake-image-bytes");
    await fs.writeFile(path.join(book, "002.gif"), "fake-image-bytes");
    await fs.writeFile(path.join(book, "003.bmp"), "fake-image-bytes");

    await scanDirectory(lib);

    expect((await db("Book").where("path", book).first()).page_count).toBe(3);
  });

  it("폴더 안 info.txt를 제자리에서 고치면 다시 읽는다", async () => {
    const { lib, book } = await scannedFolderBook(info("원래 제목"));
    const infoPath = path.join(book, "info.txt");
    await fs.writeFile(infoPath, info("고친 제목"));
    await fs.utimes(infoPath, new Date(), new Date(Date.now() + 60_000));
    await keepFolderTime(book);

    await scanDirectory(lib);

    expect(await titleOf(book)).toBe("고친 제목");
  });

  it("옆 파일이 새로 생기면 다시 읽는다", async () => {
    const { lib, book } = await scannedFolderBook();
    await fs.writeFile(`${book}.info.txt`, info("옆 파일 제목"));

    await scanDirectory(lib);

    expect(await titleOf(book)).toBe("옆 파일 제목");
  });

  it("force면 바뀐 게 없어도 다시 읽는다", async () => {
    const { lib, book } = await scannedFolderBook(info("원래 제목"));

    await scanDirectory(lib, { force: true });

    expect(await titleOf(book)).toBe("원래 제목");
  });
});

describe("isFolderUnchanged", () => {
  const cached = { file_mtime: 1000, file_size: null, page_count: 3 };

  it("캐시가 없거나 비어 있으면 다시 읽는다", () => {
    expect(isFolderUnchanged(undefined, 1000, 3, null)).toBe(false);
    expect(
      isFolderUnchanged({ ...cached, file_mtime: null }, 1000, 3, null),
    ).toBe(false);
    expect(
      isFolderUnchanged({ ...cached, page_count: null }, 1000, 3, null),
    ).toBe(false);
  });

  it("세 값이 모두 같아야 건너뛴다", () => {
    expect(isFolderUnchanged(cached, 1000, 3, null)).toBe(true);
    expect(isFolderUnchanged(cached, 2000, 3, null)).toBe(false);
    expect(isFolderUnchanged(cached, 1000, 4, null)).toBe(false);
    expect(isFolderUnchanged(cached, 1000, 3, 500)).toBe(false);
  });
});
