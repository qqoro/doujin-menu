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
import { ZipArchive } from "archiver";
import * as fsSync from "fs";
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

const thumbnailMock = vi.hoisted(() => ({
  generateThumbnailForBook: vi.fn(async (_bookId: number) => null),
}));
vi.mock("../../../src/main/handlers/thumbnailHandler.js", () => ({
  generateThumbnailForBook: thumbnailMock.generateThumbnailForBook,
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

import { handleRescanBookMetadata } from "../../../src/main/handlers/directoryHandler.js";
import { scanDirectory } from "../../../src/main/services/bookScan/libraryScan.js";
import { formatInfoContent } from "../../../src/main/parsers/infoTxtFormat.js";
import type { BookInfoFields } from "../../../src/types/ipc.js";

let db: Knex;
let tempRoot: string;
let caseIndex = 0;

const info = (overrides: Partial<BookInfoFields> = {}) =>
  formatInfoContent({
    hitomi_id: "",
    title: "기본 제목",
    artists: [],
    groups: [],
    type: "manga",
    series: [],
    characters: [],
    tags: [],
    language: "korean",
    ...overrides,
  });

async function createZip(zipPath: string, innerInfo?: string): Promise<void> {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const output = fsSync.createWriteStream(zipPath);
    const archive = new ZipArchive({ zlib: { level: 0 } });
    output.on("close", () => resolvePromise());
    archive.on("error", rejectPromise);
    archive.pipe(output);
    archive.append(Buffer.from("fake-image-bytes"), { name: "001.jpg" });
    if (innerInfo) archive.append(Buffer.from(innerInfo), { name: "info.txt" });
    archive.finalize();
  });
}

async function createFolderBook(folderPath: string, innerInfo?: string) {
  await fs.mkdir(folderPath, { recursive: true });
  await fs.writeFile(path.join(folderPath, "001.jpg"), "fake-image-bytes");
  if (innerInfo)
    await fs.writeFile(path.join(folderPath, "info.txt"), innerInfo);
}

async function newLibrary(): Promise<string> {
  const dir = path.join(tempRoot, `lib-${caseIndex++}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

const bookAt = (bookPath: string) => db("Book").where("path", bookPath).first();

/** 사용자가 쌓은 값. 다시 연결되면 그대로 남아야 한다 */
async function markAsRead(bookId: number) {
  await db("Book")
    .where("id", bookId)
    .update({ is_favorite: true, rating: 4, current_page: 1 });
  await db("BookHistory").insert({ book_id: bookId });
}

async function expectUserDataKept(bookId: number) {
  const book = await db("Book").where("id", bookId).first();
  expect(book.is_favorite).toBeTruthy();
  expect(book.rating).toBe(4);
  expect(book.current_page).toBe(1);
  expect(await db("BookHistory").where("book_id", bookId)).toHaveLength(1);
}

describe("이름이 바뀐 책 다시 연결", () => {
  beforeAll(async () => {
    db = await createTestDb();
    dbRef.current = db;
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "book-relink-"));
  });

  beforeEach(async () => {
    await truncateAll(db);
    thumbnailMock.generateThumbnailForBook.mockClear();
  });

  afterAll(async () => {
    await db.destroy();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("폴더 이름을 바꾸면 같은 행이 새 경로를 가리키고 사용자 데이터가 남는다", async () => {
    const lib = await newLibrary();
    const oldPath = path.join(lib, "[작가] 제목 (1)");
    const newPath = path.join(lib, "제목 1권");
    await createFolderBook(oldPath);
    await scanDirectory(lib);
    const original = await bookAt(oldPath);
    await markAsRead(original.id);

    await fs.rename(oldPath, newPath);
    const result = await scanDirectory(lib);

    const relinked = await bookAt(newPath);
    expect(relinked.id).toBe(original.id);
    expect(relinked.title).toBe("제목 1권");
    expect(await db("Book")).toHaveLength(1);
    expect(result.added).toBe(0);
    expect(result.deleted).toBe(0);
    await expectUserDataKept(original.id);
  });

  it("ZIP 이름을 바꿔도 같은 행을 살린다", async () => {
    const lib = await newLibrary();
    const oldPath = path.join(lib, "a.cbz");
    const newPath = path.join(lib, "b.cbz");
    await createZip(oldPath);
    await scanDirectory(lib);
    const original = await bookAt(oldPath);
    await markAsRead(original.id);

    await fs.rename(oldPath, newPath);
    await scanDirectory(lib);

    expect((await bookAt(newPath)).id).toBe(original.id);
    expect(await db("Book")).toHaveLength(1);
    await expectUserDataKept(original.id);
  });

  it("압축 책의 옆 파일도 새 이름으로 옮겨 고친 정보를 지킨다", async () => {
    const lib = await newLibrary();
    const oldPath = path.join(lib, "a.cbz");
    const newPath = path.join(lib, "b.cbz");
    await createZip(oldPath, info({ title: "압축 안" }));
    await fs.writeFile(`${oldPath}.info.txt`, info({ title: "고친 제목" }));
    await scanDirectory(lib);
    expect((await bookAt(oldPath)).title).toBe("고친 제목");

    await fs.rename(oldPath, newPath);
    await scanDirectory(lib);

    expect((await bookAt(newPath)).title).toBe("고친 제목");
    expect(fsSync.existsSync(`${newPath}.info.txt`)).toBe(true);
    expect(fsSync.existsSync(`${oldPath}.info.txt`)).toBe(false);
  });

  it("새 이름의 옆 파일이 이미 있으면 덮어쓰지 않는다", async () => {
    const lib = await newLibrary();
    const oldPath = path.join(lib, "a.cbz");
    const newPath = path.join(lib, "b.cbz");
    await createZip(oldPath);
    await fs.writeFile(`${oldPath}.info.txt`, info({ title: "옛 옆 파일" }));
    await scanDirectory(lib);

    await fs.rename(oldPath, newPath);
    await fs.writeFile(`${newPath}.info.txt`, info({ title: "새 옆 파일" }));
    await scanDirectory(lib);

    expect((await bookAt(newPath)).title).toBe("새 옆 파일");
    expect(fsSync.existsSync(`${oldPath}.info.txt`)).toBe(true);
  });

  it("이름과 함께 내용도 바뀌면 hitomi id로 잇는다", async () => {
    const lib = await newLibrary();
    const oldPath = path.join(lib, "old-name");
    const newPath = path.join(lib, "new-name");
    await createFolderBook(oldPath, info({ hitomi_id: "123456" }));
    await scanDirectory(lib);
    const original = await bookAt(oldPath);
    await markAsRead(original.id);

    await fs.rename(oldPath, newPath);
    await fs.writeFile(path.join(newPath, "002.jpg"), "more-bytes");
    await fs.utimes(newPath, new Date(), new Date(Date.now() + 60_000));
    await scanDirectory(lib);

    const relinked = await bookAt(newPath);
    expect(relinked.id).toBe(original.id);
    expect(relinked.page_count).toBe(2);
    await expectUserDataKept(original.id);
  });

  it("구별할 수 없는 두 권을 함께 바꾸면 잇지 않고 새 책으로 둔다", async () => {
    const lib = await newLibrary();
    const same = new Date("2026-01-01T00:00:00Z");
    const names = ["a", "b"];
    for (const name of names) {
      await createFolderBook(path.join(lib, name));
      await fs.utimes(path.join(lib, name), same, same);
    }
    await scanDirectory(lib);
    const originalIds = (await db("Book")).map((book) => book.id);

    for (const name of names) {
      await fs.rename(path.join(lib, name), path.join(lib, `${name}-renamed`));
    }
    const result = await scanDirectory(lib);

    const books = await db("Book");
    expect(books).toHaveLength(2);
    expect(books.some((book) => originalIds.includes(book.id))).toBe(false);
    expect(result.added).toBe(2);
    expect(result.deleted).toBe(2);
  });

  it("지운 새 행의 썸네일은 만들지 않는다", async () => {
    const lib = await newLibrary();
    const oldPath = path.join(lib, "old");
    await createFolderBook(oldPath);
    await scanDirectory(lib);
    thumbnailMock.generateThumbnailForBook.mockClear();

    await fs.rename(oldPath, path.join(lib, "new"));
    await scanDirectory(lib);

    const liveIds = new Set((await db("Book")).map((book) => book.id));
    const requested = thumbnailMock.generateThumbnailForBook.mock.calls.map(
      ([bookId]) => bookId,
    );
    expect(requested.every((bookId) => liveIds.has(bookId))).toBe(true);
  });
});

describe("메타데이터 재스캔 (우클릭)", () => {
  beforeAll(async () => {
    db = await createTestDb();
    dbRef.current = db;
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "book-rescan-"));
  });

  afterAll(async () => {
    await db.destroy();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("책 경로가 없으면 성공으로 속이지 않고 실패를 알린다", async () => {
    const lib = await newLibrary();
    const oldPath = path.join(lib, "gone");
    await createFolderBook(oldPath);
    await scanDirectory(lib);
    const book = await bookAt(oldPath);
    await fs.rm(oldPath, { recursive: true });

    const result = await handleRescanBookMetadata(book.id);

    expect(result.success).toBe(false);
    expect(result.error).toContain("찾을 수 없습니다");
  });
});
