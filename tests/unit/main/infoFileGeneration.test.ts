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

const requestScan = vi.fn((_folders: readonly string[]) => {});
vi.mock("../../../src/main/services/bookScan/scanJob.js", () => ({
  requestScan: (folders: readonly string[]) => requestScan(folders),
  whenScanIdle: async () => {},
}));

const libraryFolders: string[] = [];
vi.mock("../../../src/main/handlers/configHandler.js", () => ({
  store: { get: vi.fn(() => libraryFolders) },
}));

const broadcast = vi.fn((_channel: string, _payload?: unknown) => {});
vi.mock("../../../src/main/utils/broadcast.js", () => ({
  sendTo: vi.fn(),
  broadcast: (channel: string, payload?: unknown) =>
    broadcast(channel, payload),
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
} from "../../../src/main/handlers/etcHandler.js";
import type { GalleryFinder } from "../../../src/main/services/infoLookup/galleryFinder.js";
import { installTestPlatform } from "../../../src/main/platform/test-utils.js";
import { resetPendingLookupsForTest } from "../../../src/main/services/infoLookup/pendingStore.js";

const PATTERN = String.raw`\((\d+)\)$`;
const update = vi.fn();
const generate = (finder?: GalleryFinder) =>
  generateMissingInfoFiles(
    libraryFolders,
    new RegExp(PATTERN),
    { update },
    finder,
  );

/** ID가 없는 책으로 스캔돼 있는 것처럼 DB에 올린다 */
const addBook = (bookPath: string, extra: Record<string, unknown> = {}) => {
  const id = 10 + bookRows.length;
  bookRows.push({
    id,
    path: bookPath,
    title: path.basename(bookPath).replace(/\.(cbz|zip)$/, ""),
    cover_path: `/thumb/${id}.webp`,
    page_count: 28,
    cover_hash: "0000000000000000",
    is_offline: 0,
    ...extra,
  });
};

const jobFinished = () =>
  vi.waitFor(() =>
    expect(broadcast).toHaveBeenCalledWith(
      "job-finished",
      expect.objectContaining({ kind: "infoGeneration", ok: true }),
    ),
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
  addBook(zipPath);
}

describe("info.txt 일괄 생성", () => {
  beforeAll(async () => {
    lib = await fs.mkdtemp(path.join(os.tmpdir(), "info-gen-"));
    libraryFolders.push(lib);
  });

  beforeEach(async () => {
    retrieve.mockClear();
    requestScan.mockClear();
    broadcast.mockClear();
    update.mockClear();
    bookRows.length = 0;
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

  it("시작 전에 스캔하고, 만든 파일이 있으면 끝난 뒤 다시 스캔한다", async () => {
    await createZip(path.join(lib, "작품 (130).cbz"));

    handleGenerateMissingInfoFiles({ pattern: PATTERN, lookupLanguage: null });

    await jobFinished();
    expect(requestScan).toHaveBeenCalledTimes(2);
    expect(requestScan).toHaveBeenCalledWith(libraryFolders);
  });

  it("만든 파일이 없으면 끝난 뒤에는 스캔하지 않는다", async () => {
    await createZip(path.join(lib, "ID가 없는 작품.cbz"));

    handleGenerateMissingInfoFiles({ pattern: PATTERN, lookupLanguage: null });

    await jobFinished();
    expect(requestScan).toHaveBeenCalledTimes(1);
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
    addBook(folder);
    await fs.writeFile(`${folder}.info.txt`, "제목: 옆");

    const result = await generate();

    expect(result.createdCount).toBe(0);
    await expect(fs.access(path.join(folder, "info.txt"))).rejects.toThrow();
  });

  it("폴더는 지금처럼 폴더 안에 info.txt를 만든다", async () => {
    const folder = path.join(lib, "폴더 (127)");
    await fs.mkdir(folder);
    addBook(folder);

    const result = await generate();

    expect(result.createdCount).toBe(1);
    expect(await fs.readFile(path.join(folder, "info.txt"), "utf-8")).toBe(
      "갤러리 넘버: 127",
    );
  });

  describe("이름에 ID가 없는 책 찾기", () => {
    const find = vi.fn();
    const finder = { find };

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
      const result = await generate(finder);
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

      const again = await generate(finder);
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

      const result = await generate(finder);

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

      const result = await generate(finder);

      expect(result).toMatchObject({ createdCount: 0, notFoundCount: 1 });
      await expect(fs.access(`${zipPath}.info.txt`)).rejects.toThrow();
    });

    it("이름에 ID가 있으면 찾지 않고 그 ID를 쓴다", async () => {
      const zipPath = path.join(lib, "foo-Natsu no Hon (128).cbz");
      await createZip(zipPath);

      await generate(finder);

      expect(find).not.toHaveBeenCalled();
      expect(retrieve).toHaveBeenCalledWith(128);
    });

    it("오프라인인 책은 대상에서 뺀다", async () => {
      const zipPath = path.join(lib, "foo-Natsu no Hon.cbz");
      await createZip(zipPath);
      bookRows[0].is_offline = 1;

      const result = await generate(finder);

      expect(find).not.toHaveBeenCalled();
      expect(result).toMatchObject({ notFoundCount: 0, skippedCount: 0 });
    });

    it("라이브러리 폴더 밖의 책은 대상에서 뺀다", async () => {
      addBook(
        path.join(os.tmpdir(), "outside-library", "foo-Natsu no Hon.cbz"),
      );

      const result = await generate(finder);

      expect(find).not.toHaveBeenCalled();
      expect(result).toMatchObject({ notFoundCount: 0, errorCount: 0 });
    });

    it("진행률의 전체 수는 ID가 없는 책의 수다", async () => {
      await createZip(path.join(lib, "foo-Aki no Hon.cbz"));
      await createZip(path.join(lib, "foo-Natsu no Hon.cbz"));
      await fs.mkdir(path.join(lib, "책이 아닌 폴더"));
      find.mockResolvedValue({ matched: null, candidates: [] });

      await generate(finder);

      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ total: 2, current: 0 }),
        { immediate: true },
      );
    });

    it("한 권이 실패해도 다음 책으로 넘어간다", async () => {
      const first = path.join(lib, "foo-Aki no Hon.cbz");
      const second = path.join(lib, "foo-Natsu no Hon.cbz");
      await createZip(first);
      await createZip(second);
      find
        .mockRejectedValueOnce(new Error("socket hang up"))
        .mockResolvedValueOnce({ matched: { id: 778 }, candidates: [] });

      const result = await generate(finder);

      expect(result).toMatchObject({ createdCount: 1, errorCount: 1 });
    });
  });
});
