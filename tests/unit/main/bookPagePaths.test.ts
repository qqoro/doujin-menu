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
import { createWriteStream } from "fs";
import fs from "fs/promises";
import os from "os";
import path from "path";

vi.mock("electron", () => ({
  app: { getPath: () => "/mock/userData", getAppPath: () => "" },
  ipcMain: { handle: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { trashItem: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock("../../../src/main/main.js", () => ({
  console: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock("../../../src/main/handlers/configHandler.js", () => ({
  store: { get: vi.fn() },
}));

const dbRef: { current: Knex | null } = { current: null };
vi.mock("../../../src/main/db/index.js", () => ({
  get default() {
    return dbRef.current!;
  },
}));

import { handleGetBookPagePaths } from "../../../src/main/handlers/bookHandler.js";
import {
  createTestDb,
  seedBook,
  truncateAll,
} from "../../../src/main/db/test-utils.js";

let db: Knex;
let tempDir: string;

async function makeZip(name: string, fileNames: string[]): Promise<string> {
  const zipPath = path.join(tempDir, name);
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = new ZipArchive({ zlib: { level: 0 } });
    output.on("close", () => resolve());
    output.on("error", reject);
    archive.on("error", reject);
    archive.pipe(output);
    for (const fileName of fileNames) {
      archive.append(Buffer.from("x"), { name: fileName });
    }
    archive.finalize();
  });
  return zipPath;
}

describe("handleGetBookPagePaths", () => {
  beforeAll(async () => {
    db = await createTestDb();
    dbRef.current = db;
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "page-paths-"));
  });

  afterAll(async () => {
    await db.destroy();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await truncateAll(db);
  });

  it("폴더 책은 이미지 파일 수만큼 페이지 주소를 돌려준다", async () => {
    const dir = path.join(tempDir, "folder-book");
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "1.jpg"), "x");
    await fs.writeFile(path.join(dir, "2.PNG"), "x");
    await fs.writeFile(path.join(dir, "info.txt"), "x");
    const book = await seedBook(db, {
      path: dir,
      title: "폴더",
      is_favorite: true,
    });

    const result = await handleGetBookPagePaths(book.id as number);

    expect(result).toEqual({
      success: true,
      data: [`doujin-menu://${book.id}/0`, `doujin-menu://${book.id}/1`],
      title: "폴더",
      is_favorite: 1,
    });
  });

  it("ZIP 책은 이미지 엔트리 수만큼 페이지 주소를 돌려준다", async () => {
    const zipPath = await makeZip("book.cbz", [
      "p1.jpg",
      "sub/p2.webp",
      "info.txt",
    ]);
    const book = await seedBook(db, { path: zipPath });

    const result = await handleGetBookPagePaths(book.id as number);

    expect(result.success).toBe(true);
    expect(result.data).toEqual([
      `doujin-menu://${book.id}/0`,
      `doujin-menu://${book.id}/1`,
    ]);
  });

  it("열 수 없는 ZIP은 던지지 않고 실패 응답을 돌려준다", async () => {
    const zipPath = path.join(tempDir, "broken.zip");
    await fs.writeFile(zipPath, "zip이 아닌 내용");
    const book = await seedBook(db, { path: zipPath });

    const result = await handleGetBookPagePaths(book.id as number);

    expect(result.success).toBe(false);
    expect(typeof result.error).toBe("string");
  });

  it("없는 책은 실패 응답을 돌려준다", async () => {
    const result = await handleGetBookPagePaths(999);
    expect(result).toEqual({
      success: false,
      error: "Book not found or path missing",
    });
  });

  it("폴더도 ZIP도 아닌 경로는 지원하지 않는 형식으로 답한다", async () => {
    const filePath = path.join(tempDir, "notzip");
    await fs.writeFile(filePath, "x");
    const book = await seedBook(db, { path: filePath });

    const result = await handleGetBookPagePaths(book.id as number);

    expect(result).toEqual({
      success: false,
      error: "Unsupported book format",
    });
  });
});
