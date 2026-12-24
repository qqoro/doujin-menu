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

vi.mock("../../../src/main/handlers/thumbnailHandler.js", () => ({
  generateThumbnailForBook: vi.fn(async () => null),
  handleGenerateThumbnail: vi.fn(async () => null),
}));

vi.mock("../../../src/main/services/seriesAssignment/runner.js", () => ({
  runSeriesJob: vi.fn(async () => ({ created: 0, updated: 0, removed: 0 })),
}));

const dbRef: { current: Knex | null } = { current: null };
vi.mock("../../../src/main/db/index.js", () => ({
  get default() {
    return dbRef.current!;
  },
}));

import { fillMissingFingerprints } from "../../../src/main/services/bookFingerprint/backfill.js";
import { scanDirectory } from "../../../src/main/services/bookScan/libraryScan.js";
import { scanFile } from "../../../src/main/services/bookScan/singleBook.js";

let db: Knex;
let tempRoot: string;
let caseIndex = 0;

const PAGES = { "001.jpg": "첫 장", "002.jpg": "둘째 장입니다" };

async function createZip(zipPath: string, pages: Record<string, string>) {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const output = fsSync.createWriteStream(zipPath);
    const archive = new ZipArchive({ zlib: { level: 0 } });
    output.on("close", () => resolvePromise());
    archive.on("error", rejectPromise);
    archive.pipe(output);
    for (const [name, content] of Object.entries(pages)) {
      archive.append(Buffer.from(content), { name });
    }
    archive.finalize();
  });
}

async function createFolderBook(
  folderPath: string,
  pages: Record<string, string>,
) {
  await fs.mkdir(folderPath, { recursive: true });
  for (const [name, content] of Object.entries(pages)) {
    await fs.writeFile(path.join(folderPath, name), content);
  }
}

/** 빈 루트는 오프라인으로 처리되므로 자리를 지키는 책을 하나 넣어 둔다 */
async function newLibrary(): Promise<string> {
  const dir = path.join(tempRoot, `lib-${caseIndex++}`);
  await fs.mkdir(dir, { recursive: true });
  await createZip(path.join(dir, "자리지킴.cbz"), { "001.jpg": "다른 책" });
  return dir;
}

const bookAt = (bookPath: string) => db("Book").where("path", bookPath).first();

async function markAsRead(bookId: number) {
  await db("Book").where("id", bookId).update({
    is_favorite: true,
    rating: 4,
    current_page: 2,
    last_read_at: "2026-03-01 10:00:00",
    added_at: "2025-01-01 00:00:00",
  });
  await db("BookHistory").insert({
    book_id: bookId,
    viewed_at: "2026-03-01 10:00:00",
  });
}

async function expectUserDataRestored(bookPath: string) {
  const book = await bookAt(bookPath);
  expect(book.is_favorite).toBeTruthy();
  expect(book.rating).toBe(4);
  expect(book.current_page).toBe(2);
  expect(book.last_read_at).toBe("2026-03-01 10:00:00");
  expect(book.added_at).toBe("2025-01-01 00:00:00");
  expect(await db("BookHistory").where("book_id", book.id)).toHaveLength(1);
  expect(await db("BookArchive")).toHaveLength(0);
}

describe("라이브러리 폴더를 넘나든 책의 기록", () => {
  beforeAll(async () => {
    db = await createTestDb();
    dbRef.current = db;
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "book-archive-scan-"));
  });

  beforeEach(async () => {
    await truncateAll(db);
  });

  afterAll(async () => {
    await db.destroy();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("압축 책은 스캔하면서 지문이 들어간다", async () => {
    const lib = await newLibrary();
    await createZip(path.join(lib, "a.cbz"), PAGES);

    await scanDirectory(lib);

    expect((await bookAt(path.join(lib, "a.cbz"))).fingerprint).toMatch(
      /^[0-9a-f]{32}$/,
    );
  });

  it("옛 폴더가 먼저 스캔되면 보관했다가 새 폴더 스캔에서 돌려준다", async () => {
    const [from, to] = [await newLibrary(), await newLibrary()];
    const oldPath = path.join(from, "a.cbz");
    const newPath = path.join(to, "옮긴 이름.cbz");
    await createZip(oldPath, PAGES);
    await scanDirectory(from);
    await scanDirectory(to);
    await markAsRead((await bookAt(oldPath)).id);

    await fs.rename(oldPath, newPath);
    await scanDirectory(from);
    expect(await bookAt(oldPath)).toBeUndefined();
    expect(await db("BookArchive")).toHaveLength(1);
    await scanDirectory(to);

    await expectUserDataRestored(newPath);
  });

  it("새 폴더가 먼저 스캔되면 옛 책이 사라질 때 새 책에 바로 넘긴다", async () => {
    const [from, to] = [await newLibrary(), await newLibrary()];
    const oldPath = path.join(from, "a.cbz");
    const newPath = path.join(to, "a.cbz");
    await createZip(oldPath, PAGES);
    await scanDirectory(from);
    await scanDirectory(to);
    await markAsRead((await bookAt(oldPath)).id);

    await fs.rename(oldPath, newPath);
    await scanDirectory(to);
    expect((await bookAt(newPath)).rating).toBe(0);
    await scanDirectory(from);

    await expectUserDataRestored(newPath);
  });

  it("폴더 책은 지문이 채워진 뒤에 보관되고, 돌아온 뒤 지문이 채워질 때 돌려받는다", async () => {
    const [from, to] = [await newLibrary(), await newLibrary()];
    const oldPath = path.join(from, "폴더 책");
    const newPath = path.join(to, "폴더 책");
    await createFolderBook(oldPath, PAGES);
    await scanDirectory(from);
    await scanDirectory(to);
    expect((await bookAt(oldPath)).fingerprint).toBeNull();
    await fillMissingFingerprints();
    expect((await bookAt(oldPath)).fingerprint).not.toBeNull();
    await markAsRead((await bookAt(oldPath)).id);

    await fs.rename(oldPath, newPath);
    await scanDirectory(from);
    await scanDirectory(to);
    expect((await bookAt(newPath)).rating).toBe(0);
    await fillMissingFingerprints();

    await expectUserDataRestored(newPath);
  });

  it("폴더 책을 압축해 다른 폴더에 넣어도 같은 책으로 돌려받는다", async () => {
    const [from, to] = [await newLibrary(), await newLibrary()];
    const oldPath = path.join(from, "폴더 책");
    const newPath = path.join(to, "압축함.cbz");
    await createFolderBook(oldPath, PAGES);
    await scanDirectory(from);
    await fillMissingFingerprints();
    await markAsRead((await bookAt(oldPath)).id);

    await createZip(newPath, PAGES);
    await fs.rm(oldPath, { recursive: true });
    await scanDirectory(from);
    await scanDirectory(to);

    await expectUserDataRestored(newPath);
  });

  it("책 한 권만 다시 읽어 들일 때(다운로드 완료 등)도 돌려준다", async () => {
    const [from, to] = [await newLibrary(), await newLibrary()];
    const oldPath = path.join(from, "폴더 책");
    const newPath = path.join(to, "폴더 책");
    await createFolderBook(oldPath, PAGES);
    await scanFile(oldPath);
    expect((await bookAt(oldPath)).fingerprint).not.toBeNull();
    await markAsRead((await bookAt(oldPath)).id);

    await fs.rename(oldPath, newPath);
    await scanDirectory(from);
    await scanFile(newPath);

    await expectUserDataRestored(newPath);
  });

  it("같은 폴더 안에서 옮긴 책은 보관을 거치지 않고 같은 행으로 남는다", async () => {
    const lib = await newLibrary();
    const oldPath = path.join(lib, "a.cbz");
    const newPath = path.join(lib, "하위", "b.cbz");
    await createZip(oldPath, PAGES);
    await scanDirectory(lib);
    const original = await bookAt(oldPath);
    await markAsRead(original.id);

    await fs.mkdir(path.dirname(newPath));
    await fs.rename(oldPath, newPath);
    // 복사하면 수정 시각이 달라지는 경우처럼, 지문만으로 짝이 맞아야 한다
    await fs.utimes(newPath, new Date(), new Date(Date.now() + 60_000));
    await scanDirectory(lib);

    expect((await bookAt(newPath)).id).toBe(original.id);
    await expectUserDataRestored(newPath);
  });

  it("읽지 않은 책은 사라져도 보관함에 남지 않는다", async () => {
    const lib = await newLibrary();
    const bookPath = path.join(lib, "a.cbz");
    await createZip(bookPath, PAGES);
    await scanDirectory(lib);

    await fs.rm(bookPath);
    await scanDirectory(lib);

    expect(await bookAt(bookPath)).toBeUndefined();
    expect(await db("BookArchive")).toHaveLength(0);
  });
});
