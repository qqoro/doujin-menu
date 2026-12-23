import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ZipArchive } from "archiver";
import * as fsSync from "fs";
import fs from "fs/promises";
import os from "os";
import path from "path";

vi.mock("electron", () => ({
  app: { getPath: () => "/mock/userData", getAppPath: () => "" },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: {},
}));

vi.mock("../../../src/main/main.js", () => ({
  console: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock("../../../src/main/db/index.js", () => ({ default: {} }));

const libraryFolders: string[] = [];
vi.mock("../../../src/main/handlers/configHandler.js", () => ({
  store: { get: vi.fn(() => libraryFolders) },
}));

vi.mock("../../../src/main/utils/broadcast.js", () => ({
  sendTo: vi.fn(),
  broadcast: vi.fn(),
}));

const retrieve = vi.fn(async (id: number) => ({ id }));
vi.mock("../../../src/main/services/hitomi/client.js", () => ({
  hitomi: { galleries: { retrieve: (id: number) => retrieve(id) } },
}));

vi.mock("../../../src/main/services/hitomi/gallery.js", () => ({
  buildInfoContent: (gallery: { id: number }) => `갤러리 넘버: ${gallery.id}`,
}));

import {
  generateMissingInfoFiles,
  handleGenerateMissingInfoFiles,
  type InfoLookup,
} from "../../../src/main/handlers/etcHandler.js";

const PATTERN = String.raw`\((\d+)\)$`;
const generate = (lookup?: InfoLookup) =>
  generateMissingInfoFiles(
    libraryFolders,
    new RegExp(PATTERN),
    { update: () => {} },
    lookup,
  );

let lib: string;

async function createZip(zipPath: string, withInfo = false) {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const output = fsSync.createWriteStream(zipPath);
    const archive = new ZipArchive({ zlib: { level: 0 } });
    output.on("close", () => resolvePromise());
    archive.on("error", rejectPromise);
    archive.pipe(output);
    archive.append(Buffer.from("img"), { name: "001.jpg" });
    if (withInfo) archive.append(Buffer.from("제목: 안"), { name: "info.txt" });
    archive.finalize();
  });
}

describe("info.txt 일괄 생성", () => {
  beforeAll(async () => {
    lib = await fs.mkdtemp(path.join(os.tmpdir(), "info-gen-"));
    libraryFolders.push(lib);
  });

  beforeEach(async () => {
    retrieve.mockClear();
    for (const entry of await fs.readdir(lib)) {
      await fs.rm(path.join(lib, entry), { recursive: true, force: true });
    }
  });

  afterAll(async () => {
    await fs.rm(lib, { recursive: true, force: true });
  });

  it("압축 파일은 확장자를 뺀 이름으로 찾고 옆 파일로 쓴다", async () => {
    const zipPath = path.join(lib, "작품 (123).cbz");
    await createZip(zipPath);

    const result = await generate();

    expect(result.createdCount).toBe(1);
    expect(retrieve).toHaveBeenCalledWith(123);
    expect(await fs.readFile(`${zipPath}.info.txt`, "utf-8")).toBe(
      "갤러리 넘버: 123",
    );
  });

  it("잘못된 정규식은 화면이 읽는 error 필드로 사유를 돌려준다", async () => {
    const result = handleGenerateMissingInfoFiles({
      pattern: "(",
      lookupLanguage: null,
    });

    expect(result.success).toBe(false);
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toContain("잘못된 정규식");
  });

  it("압축 안에 info.txt가 있으면 건너뛴다", async () => {
    const zipPath = path.join(lib, "작품 (124).zip");
    await createZip(zipPath, true);

    const result = await generate();

    expect(result.createdCount).toBe(0);
    expect(retrieve).not.toHaveBeenCalled();
    await expect(fs.access(`${zipPath}.info.txt`)).rejects.toThrow();
  });

  it("옆 파일이 이미 있으면 압축도 폴더도 건너뛴다", async () => {
    const zipPath = path.join(lib, "작품 (125).cbz");
    await createZip(zipPath);
    await fs.writeFile(`${zipPath}.info.txt`, "제목: 옆");
    const folder = path.join(lib, "폴더 (126)");
    await fs.mkdir(folder);
    await fs.writeFile(`${folder}.info.txt`, "제목: 옆");

    const result = await generate();

    expect(result.createdCount).toBe(0);
    await expect(fs.access(path.join(folder, "info.txt"))).rejects.toThrow();
  });

  it("폴더는 지금처럼 폴더 안에 info.txt를 만든다", async () => {
    const folder = path.join(lib, "폴더 (127)");
    await fs.mkdir(folder);

    const result = await generate();

    expect(result.createdCount).toBe(1);
    expect(await fs.readFile(path.join(folder, "info.txt"), "utf-8")).toBe(
      "갤러리 넘버: 127",
    );
  });

  describe("이름에 ID가 없는 책 찾기", () => {
    const find = vi.fn();
    const lookupFor = (...bookPaths: string[]): InfoLookup => ({
      books: new Map(
        bookPaths.map((bookPath) => [
          bookPath,
          { pageCount: 28, coverHash: "0000000000000000" },
        ]),
      ),
      finder: { find },
    });

    beforeEach(() => {
      find.mockReset();
    });

    it("찾은 갤러리로 옆 파일을 쓴다", async () => {
      const zipPath = path.join(lib, "foo-Natsu no Hon.cbz");
      await createZip(zipPath);
      find.mockResolvedValue({ id: 777 });

      const result = await generate(lookupFor(zipPath));

      expect(find).toHaveBeenCalledWith({
        name: "foo-Natsu no Hon",
        pageCount: 28,
        coverHash: "0000000000000000",
      });
      expect(result).toMatchObject({ createdCount: 1, notFoundCount: 0 });
      expect(await fs.readFile(`${zipPath}.info.txt`, "utf-8")).toBe(
        "갤러리 넘버: 777",
      );
    });

    it("확정하지 못한 책은 못 찾음으로 세고 파일을 쓰지 않는다", async () => {
      const zipPath = path.join(lib, "foo-Natsu no Hon.cbz");
      await createZip(zipPath);
      find.mockResolvedValue(null);

      const result = await generate(lookupFor(zipPath));

      expect(result).toMatchObject({ createdCount: 0, notFoundCount: 1 });
      await expect(fs.access(`${zipPath}.info.txt`)).rejects.toThrow();
    });

    it("이름에 ID가 있으면 찾지 않고 그 ID를 쓴다", async () => {
      const zipPath = path.join(lib, "foo-Natsu no Hon (128).cbz");
      await createZip(zipPath);

      await generate(lookupFor(zipPath));

      expect(find).not.toHaveBeenCalled();
      expect(retrieve).toHaveBeenCalledWith(128);
    });

    it("스캔된 책이 아닌 폴더는 찾지 않고 건너뛴다", async () => {
      const zipPath = path.join(lib, "묶음", "foo-Natsu no Hon.cbz");
      await fs.mkdir(path.dirname(zipPath));
      await createZip(zipPath);
      find.mockResolvedValue(null);

      const result = await generate(lookupFor(zipPath));

      expect(find).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ notFoundCount: 1, skippedCount: 1 });
    });

    it("한 권이 실패해도 다음 책으로 넘어간다", async () => {
      const first = path.join(lib, "foo-Aki no Hon.cbz");
      const second = path.join(lib, "foo-Natsu no Hon.cbz");
      await createZip(first);
      await createZip(second);
      find
        .mockRejectedValueOnce(new Error("socket hang up"))
        .mockResolvedValueOnce({ id: 778 });

      const result = await generate(lookupFor(first, second));

      expect(result).toMatchObject({ createdCount: 1, errorCount: 1 });
    });
  });
});
