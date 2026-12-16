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
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock("../../../src/main/main.js", () => ({
  console: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock("../../../src/main/handlers/configHandler.js", () => ({
  store: { get: (_key: string, fallback: unknown) => fallback, set: vi.fn() },
}));

vi.mock("../../../src/main/utils/broadcast.js", () => ({
  broadcast: vi.fn(),
  sendTo: vi.fn(),
}));

const hitomiDownload = vi.fn();
vi.mock("../../../src/main/handlers/downloaderHandler.js", () => ({
  handleDownloadGallery: (...args: unknown[]) => hitomiDownload(...args),
}));

vi.mock("../../../src/main/services/hitomi/client.js", () => ({
  hitomi: {
    galleries: { retrieve: vi.fn(() => Promise.reject(new Error("차단"))) },
  },
}));

const ehDownload = vi.fn();
vi.mock("../../../src/main/services/ehentai/download.js", () => ({
  downloadEhGallery: (...args: unknown[]) => ehDownload(...args),
  buildEhDownloadPath: vi.fn(),
  EH_COOKIE_EXPIRED_MESSAGE: "ExHentai 쿠키를 다시 넣어 주세요",
}));

const waitState = { waiting: false };
vi.mock("../../../src/main/services/ehentai/ehWait.js", () => ({
  isEhWaiting: () => waitState.waiting,
  restoreEhWait: vi.fn(),
  setEhWaitResumeListener: vi.fn(),
}));

vi.mock("../../../src/main/services/ehentai/session.js", () => ({
  getEhClient: vi.fn(),
}));

const dbRef: { current: Knex | null } = { current: null };
vi.mock("../../../src/main/db/index.js", () => ({
  get default() {
    return dbRef.current!;
  },
}));

import { createTestDb } from "../../../src/main/db/test-utils.js";
import {
  handleAddToDownloadQueue,
  kickDownloadQueue,
} from "../../../src/main/handlers/downloadQueueHandler.js";
import { rememberEhToken } from "../../../src/main/services/ehentai/tokens.js";

let db: Knex;
let addedAt = Date.parse("2026-01-01T00:00:00Z");

const insertRow = (row: Record<string, unknown>) =>
  db("DownloadQueue").insert({
    gallery_title: "제목",
    download_path: "C:\\down",
    status: "pending",
    progress: 0,
    total_files: 0,
    downloaded_files: 0,
    priority: 0,
    added_at: new Date((addedAt += 1000)).toISOString(),
    ...row,
  });

const rowOf = (source: string, sourceKey: string) =>
  db("DownloadQueue").where({ source, source_key: sourceKey }).first();

beforeAll(async () => {
  db = await createTestDb();
  dbRef.current = db;
});

afterAll(async () => {
  await db.destroy();
});

beforeEach(async () => {
  await db("DownloadQueue").delete();
  hitomiDownload.mockReset().mockResolvedValue({ success: true });
  ehDownload.mockReset().mockResolvedValue({ success: true });
  // 추가 테스트에서 큐가 EX 행을 건드리지 않게 쉬는 중으로 둔다
  waitState.waiting = true;
});

describe("EX 항목 추가", () => {
  it("source와 `${gid}/${token}` 키로 넣는다", async () => {
    const result = await handleAddToDownloadQueue({
      source: "ehentai",
      sourceKey: "4405626/8803d3c9ff",
      galleryId: 4405626,
      galleryTitle: "EX 작품",
      downloadPath: "C:\\down",
    });

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      source: "ehentai",
      source_key: "4405626/8803d3c9ff",
      gallery_id: 4405626,
    });
  });

  it("키를 주지 않으면 검색에서 기억한 토큰으로 만든다", async () => {
    rememberEhToken(4406752, "50f647a61c");

    const result = await handleAddToDownloadQueue({
      source: "ehentai",
      galleryId: 4406752,
      galleryTitle: "EX 작품",
      downloadPath: "C:\\down",
    });

    expect(result.data?.source_key).toBe("4406752/50f647a61c");
  });

  it("토큰을 모르면 거절한다", async () => {
    const result = await handleAddToDownloadQueue({
      source: "ehentai",
      galleryId: 1,
      galleryTitle: "EX 작품",
      downloadPath: "C:\\down",
    });

    expect(result.success).toBe(false);
    expect(await db("DownloadQueue").count("* as c").first()).toMatchObject({
      c: 0,
    });
  });

  it("같은 EX 항목은 두 번 넣지 않는다", async () => {
    await insertRow({
      source: "ehentai",
      source_key: "5/0123456789",
      gallery_id: 5,
    });

    const result = await handleAddToDownloadQueue({
      source: "ehentai",
      sourceKey: "5/0123456789",
      galleryId: 5,
      galleryTitle: "중복",
      downloadPath: "C:\\down",
    });

    expect(result.success).toBe(false);
  });
});

// 큐 루프가 돌기 시작하므로 파일 맨 끝에 둔다
describe("EX 쉬는 중과 큐 루프", () => {
  it("한도에 걸린 EX 항목은 진행률을 지닌 채 대기로 돌아가고 히토미 항목은 계속 받는다", async () => {
    waitState.waiting = false;
    ehDownload.mockImplementation(async () => {
      waitState.waiting = true;
      return { success: false, waiting: true };
    });
    await insertRow({
      source: "ehentai",
      source_key: "10/0123456789",
      gallery_id: 10,
      progress: 40,
      downloaded_files: 4,
    });
    await insertRow({ source: "hitomi", source_key: "11", gallery_id: 11 });

    kickDownloadQueue();

    await vi.waitFor(
      async () => {
        expect((await rowOf("hitomi", "11")).status).toBe("completed");
      },
      { timeout: 5000 },
    );
    const exRow = await rowOf("ehentai", "10/0123456789");
    expect(exRow).toMatchObject({
      status: "pending",
      progress: 40,
      downloaded_files: 4,
    });
    expect(ehDownload).toHaveBeenCalledTimes(1);
    expect(ehDownload.mock.calls[0][0]).toMatchObject({
      gid: 10,
      token: "0123456789",
    });
  });

  it.each([
    ["쿠키가 만료되면", "ExHentai 쿠키를 다시 넣어 주세요"],
    ["GP가 모자라면", "원본 이미지를 받으려면 GP가 필요합니다."],
  ])(
    "%s 남은 EX 항목도 같은 사유로 멈춘다",
    async (_label, message) => {
      waitState.waiting = false;
      ehDownload.mockResolvedValue({
        success: false,
        error: message,
        stopAllEh: true,
      });
      await insertRow({
        source: "ehentai",
        source_key: "20/0123456789",
        gallery_id: 20,
      });
      await insertRow({
        source: "ehentai",
        source_key: "21/0123456789",
        gallery_id: 21,
      });
      await insertRow({ source: "hitomi", source_key: "22", gallery_id: 22 });

      kickDownloadQueue();

      await vi.waitFor(
        async () => {
          expect((await rowOf("hitomi", "22")).status).toBe("completed");
        },
        { timeout: 8000 },
      );
      for (const key of ["20/0123456789", "21/0123456789"]) {
        expect(await rowOf("ehentai", key)).toMatchObject({
          status: "failed",
          error_message: message,
        });
      }
      expect(ehDownload).toHaveBeenCalledTimes(1);
    },
    10_000,
  );
});
