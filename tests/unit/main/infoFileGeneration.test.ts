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

const bookRows: Record<string, unknown>[] = [];
vi.mock("../../../src/main/db/index.js", () => ({
  default: () => ({
    whereNull: () => ({ select: async () => bookRows }),
  }),
}));

const scanFile = vi.fn(async (_bookPath: string) => {});
vi.mock("../../../src/main/services/bookScan/libraryScan.js", () => ({
  scanFile: (bookPath: string) => scanFile(bookPath),
}));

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
  handleGetInfoLookupPending,
  handleResolveInfoLookup,
  type InfoLookup,
} from "../../../src/main/handlers/etcHandler.js";
import { installTestPlatform } from "../../../src/main/platform/test-utils.js";
import { resetPendingLookupsForTest } from "../../../src/main/services/infoLookup/pendingStore.js";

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

    const candidate = (id: number, sameCover = true) => ({
      gallery: {
        id,
        title: { display: `Natsu no Hon ${id}` },
        files: Array.from({ length: 28 }),
        language: { name: "korean", localName: "한국어" },
      },
      thumbnailUrl: `https://thumb.test/${id}`,
      sameCover,
    });

    beforeEach(() => {
      find.mockReset();
      scanFile.mockClear();
      bookRows.length = 0;
      // 호출할 때마다 새 userData 폴더를 쓴다
      installTestPlatform();
      resetPendingLookupsForTest();
    });

    /** 후보 둘 중에 못 고른 책 하나를 목록에 올린다 */
    const leavePending = async () => {
      const zipPath = path.join(lib, "foo-Natsu no Hon.cbz");
      await createZip(zipPath);
      find.mockResolvedValue({
        matched: null,
        candidates: [candidate(1), candidate(2)],
      });
      bookRows.push({
        id: 10,
        path: zipPath,
        title: "foo-Natsu no Hon",
        cover_path: "/thumb/10.webp",
        page_count: 28,
      });
      const result = await generate(lookupFor(zipPath));
      return { zipPath, result };
    };

    it("후보가 있는데 못 고른 책은 확인 필요로 남기고 파일을 쓰지 않는다", async () => {
      const { zipPath, result } = await leavePending();

      expect(result).toMatchObject({
        createdCount: 0,
        pendingCount: 1,
        notFoundCount: 0,
      });
      await expect(fs.access(`${zipPath}.info.txt`)).rejects.toThrow();
      expect(await handleGetInfoLookupPending()).toEqual([
        {
          bookId: 10,
          path: zipPath,
          title: "foo-Natsu no Hon",
          coverPath: "/thumb/10.webp",
          pageCount: 28,
          candidates: [
            {
              id: 1,
              title: "Natsu no Hon 1",
              pageCount: 28,
              language: "한국어",
              thumbnailUrl: "https://thumb.test/1",
              sameCover: true,
            },
            expect.objectContaining({ id: 2 }),
          ],
        },
      ]);
    });

    it("확인 필요 목록은 다시 켜도 남아 있다", async () => {
      await leavePending();
      resetPendingLookupsForTest();

      expect(await handleGetInfoLookupPending()).toHaveLength(1);
    });

    it("후보를 고르면 그 갤러리로 파일을 쓰고 책을 다시 읽은 뒤 목록에서 뺀다", async () => {
      const { zipPath } = await leavePending();

      const result = await handleResolveInfoLookup({
        path: zipPath,
        galleryId: 2,
      });

      expect(result).toEqual({ success: true });
      expect(await fs.readFile(`${zipPath}.info.txt`, "utf-8")).toBe(
        "갤러리 넘버: 2",
      );
      expect(scanFile).toHaveBeenCalledWith(zipPath);
      expect(await handleGetInfoLookupPending()).toEqual([]);
    });

    it("후보에 없는 번호나 목록에 없는 경로는 거절하고 아무것도 쓰지 않는다", async () => {
      const { zipPath } = await leavePending();
      const outside = path.join(lib, "other.cbz");

      expect(
        await handleResolveInfoLookup({ path: zipPath, galleryId: 999 }),
      ).toMatchObject({ success: false });
      expect(
        await handleResolveInfoLookup({ path: outside, galleryId: 1 }),
      ).toMatchObject({ success: false });
      await expect(fs.access(`${zipPath}.info.txt`)).rejects.toThrow();
      await expect(fs.access(`${outside}.info.txt`)).rejects.toThrow();
    });

    it("해당 없음으로 뺀 책은 다시 찾아도 목록에 오르지 않는다", async () => {
      const { zipPath } = await leavePending();

      await handleResolveInfoLookup({ path: zipPath, galleryId: null });
      expect(await handleGetInfoLookupPending()).toEqual([]);

      const again = await generate(lookupFor(zipPath));
      expect(again.pendingCount).toBe(1);
      expect(await handleGetInfoLookupPending()).toEqual([]);
    });

    it("그사이 지워진 책은 목록에 내보내지 않는다", async () => {
      await leavePending();
      bookRows.length = 0;

      expect(await handleGetInfoLookupPending()).toEqual([]);
    });

    it("찾은 갤러리로 옆 파일을 쓴다", async () => {
      const zipPath = path.join(lib, "foo-Natsu no Hon.cbz");
      await createZip(zipPath);
      find.mockResolvedValue({ matched: { id: 777 }, candidates: [] });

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
      find.mockResolvedValue({ matched: null, candidates: [] });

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
      find.mockResolvedValue({ matched: null, candidates: [] });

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
        .mockResolvedValueOnce({ matched: { id: 778 }, candidates: [] });

      const result = await generate(lookupFor(first, second));

      expect(result).toMatchObject({ createdCount: 1, errorCount: 1 });
    });
  });
});
