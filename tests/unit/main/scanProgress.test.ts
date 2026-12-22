import {
  afterAll,
  afterEach,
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
import type { LibraryScanProgress } from "../../../src/types/ipc.js";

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

const sent = vi.hoisted(() => [] as { channel: string; payload: unknown }[]);
vi.mock("../../../src/main/utils/broadcast.js", () => ({
  broadcast: (channel: string, payload: unknown) => {
    sent.push({ channel, payload });
  },
  sendTo: vi.fn(),
}));

const thumbnail = vi.hoisted(() => ({ fail: false }));
vi.mock("../../../src/main/handlers/thumbnailHandler.js", () => ({
  generateThumbnailForBook: vi.fn(async (bookId: number) =>
    thumbnail.fail
      ? null
      : { bookId, thumbnailPath: `/thumbs/${bookId}.webp`, hash: "0f0f" },
  ),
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

import { generateThumbnailForBook } from "../../../src/main/handlers/thumbnailHandler.js";
import {
  scanDirectory,
  scanFile,
} from "../../../src/main/services/bookScan/libraryScan.js";
import { createScanProgress } from "../../../src/main/services/bookScan/scanProgress.js";
import { generateThumbnails } from "../../../src/main/services/bookScan/thumbnailStage.js";

let db: Knex;
let tempRoot: string;
let caseIndex = 0;

async function libraryWith(bookNames: string[]) {
  const lib = path.join(tempRoot, `lib-${caseIndex++}`);
  for (const name of bookNames) {
    await fs.mkdir(path.join(lib, name), { recursive: true });
    await fs.writeFile(path.join(lib, name, "001.jpg"), "fake-image-bytes");
  }
  return lib;
}

/** 화면에 나간 진행률 알림을 한 줄씩으로 줄인다 */
function progressLines(lib: string) {
  const events = sent
    .filter((item) => item.channel === "library-scan-progress")
    .map((item) => item.payload as LibraryScanProgress);
  expect(events.every((event) => event.folderPath === lib)).toBe(true);
  return events.map(
    (e) =>
      `${e.phase} ${e.progress}% ${e.processedCount}/${e.totalCount} ` +
      `+${e.addedCount} ~${e.updatedCount} -${e.deletedCount} ${e.currentFile}`,
  );
}

describe("스캔 진행률 알림", () => {
  beforeAll(async () => {
    db = await createTestDb();
    dbRef.current = db;
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "scan-progress-"));
  });

  beforeEach(async () => {
    await truncateAll(db);
    sent.length = 0;
    thumbnail.fail = false;
    // 알림 간격 제한에 걸리지 않게 호출마다 1초씩 흐르게 한다
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await db.destroy();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("처음 스캔하면 세기, 스캔, 썸네일, 시리즈, 완료 순서로 알린다", async () => {
    const lib = await libraryWith(["가", "나", "다"]);

    await scanDirectory(lib);

    expect(progressLines(lib)).toMatchInlineSnapshot(`
      [
        "counting 0% 0/0 +0 ~0 -0 null",
        "scanning 0% 0/3 +0 ~0 -0 null",
        "thumbnails 33% 3/3 +3 ~0 -0 썸네일 생성 중 (1/3)",
        "thumbnails 67% 3/3 +3 ~0 -0 썸네일 생성 중 (2/3)",
        "thumbnails 100% 3/3 +3 ~0 -0 썸네일 생성 중 (3/3)",
        "series 0% 3/3 +3 ~0 -0 시리즈 자동 감지 중...",
        "completed 100% 3/3 +3 ~0 -0 null",
      ]
    `);
  });

  it("시놀로지의 @eaDir과 #recycle은 책으로 잡지 않고, 전에 잡힌 것은 지운다", async () => {
    const lib = await libraryWith([
      "가",
      "@eaDir/책.cbz",
      "가/@eaDir/001.jpg",
      "#recycle/지운 책",
    ]);
    await db("Book").insert({
      title: "책.cbz",
      path: path.join(lib, "@eaDir", "책.cbz"),
      page_count: 1,
    });

    await scanDirectory(lib);

    expect(await db("Book").pluck("path")).toEqual([path.join(lib, "가")]);
  });

  it("바뀐 책이 없으면 썸네일과 시리즈 단계 없이 끝난다", async () => {
    const lib = await libraryWith(["가", "나"]);
    await scanDirectory(lib);
    sent.length = 0;

    await scanDirectory(lib);

    expect(progressLines(lib)).toMatchInlineSnapshot(`
      [
        "counting 0% 0/0 +0 ~0 -0 null",
        "scanning 0% 0/2 +0 ~0 -0 null",
        "scanning 50% 1/2 +0 ~0 -0 가",
        "scanning 100% 2/2 +0 ~0 -0 나",
        "completed 100% 2/2 +0 ~0 -0 null",
      ]
    `);
  });

  it("책을 지우고 다시 스캔하면 삭제 수가 완료 알림에 실린다", async () => {
    const lib = await libraryWith(["가", "나"]);
    await scanDirectory(lib);
    await fs.rm(path.join(lib, "나"), { recursive: true });
    sent.length = 0;

    await scanDirectory(lib);

    expect(progressLines(lib)).toMatchInlineSnapshot(`
      [
        "counting 0% 0/0 +0 ~0 -0 null",
        "scanning 0% 0/1 +0 ~0 -0 null",
        "scanning 100% 1/1 +0 ~0 -0 가",
        "completed 100% 1/1 +0 ~0 -1 null",
      ]
    `);
  });

  it("지난 스캔에서 표지를 못 만든 책은 바뀐 게 없어도 다시 시도한다", async () => {
    const lib = await libraryWith(["가", "나"]);
    thumbnail.fail = true;
    await scanDirectory(lib);
    thumbnail.fail = false;
    sent.length = 0;

    await scanDirectory(lib);

    expect(progressLines(lib).filter((line) => line.startsWith("thumbnails")))
      .toMatchInlineSnapshot(`
        [
          "thumbnails 50% 2/2 +0 ~0 -0 썸네일 생성 중 (1/2)",
          "thumbnails 100% 2/2 +0 ~0 -0 썸네일 생성 중 (2/2)",
        ]
      `);
    const books = await db("Book").select("cover_path", "cover_hash");
    expect(books.every((book) => book.cover_path !== null)).toBe(true);
    expect(books.every((book) => book.cover_hash === "0f0f")).toBe(true);
  });

  it("표지가 이미 있는 책은 다시 만들지 않는다", async () => {
    const lib = await libraryWith(["가", "나"]);
    await scanDirectory(lib);
    vi.mocked(generateThumbnailForBook).mockClear();

    await scanDirectory(lib);

    expect(generateThumbnailForBook).not.toHaveBeenCalled();
  });

  it("오프라인 책은 표지가 없어도 다시 시도하지 않는다", async () => {
    const lib = path.join(tempRoot, "분리된-폴더");
    await db("Book").insert({
      title: "분리된 책",
      path: path.join(lib, "가"),
      page_count: 1,
      is_offline: true,
    });
    vi.mocked(generateThumbnailForBook).mockClear();

    await generateThumbnails(lib, [], createScanProgress(lib));

    expect(generateThumbnailForBook).not.toHaveBeenCalled();
  });

  it("한 번에 저장하는 묶음을 넘겨도 표지를 하나도 빠뜨리지 않는다", async () => {
    const names = Array.from({ length: 110 }, (_, index) => `책-${index}`);
    const lib = await libraryWith(names);

    await scanDirectory(lib);

    const covered = await db("Book").whereNotNull("cover_path").count({
      count: "*",
    });
    expect(Number(covered[0].count)).toBe(110);
  }, 30_000);

  it("책 한 권만 다시 읽을 때도 표지 지문을 함께 저장한다", async () => {
    const lib = await libraryWith(["가"]);

    await scanFile(path.join(lib, "가"));

    const book = await db("Book").first();
    expect(book.cover_path).toBe(`/thumbs/${book.id}.webp`);
    expect(book.cover_hash).toBe("0f0f");
  });

  it("폴더에 접근할 수 없으면 완료 알림 하나만 보낸다", async () => {
    const lib = path.join(tempRoot, "없는-폴더");

    await scanDirectory(lib);

    expect(progressLines(lib)).toMatchInlineSnapshot(`
      [
        "completed 100% 0/0 +0 ~0 -0 null",
      ]
    `);
  });
});
