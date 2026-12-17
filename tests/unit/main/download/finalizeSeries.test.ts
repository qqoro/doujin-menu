import { afterAll, beforeAll, expect, it, vi } from "vitest";
import fs from "fs/promises";
import type { Knex } from "knex";
import os from "os";
import path from "path";

const config: Record<string, unknown> = {};
vi.mock("../../../../src/main/handlers/configHandler.js", () => ({
  store: {
    get: (key: string, fallback: unknown) => config[key] ?? fallback,
  },
}));

vi.mock("electron", () => ({
  app: { getPath: () => "/mock/userData", getAppPath: () => "" },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  dialog: {},
  shell: {},
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock("../../../../src/main/main.js", () => ({
  console: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock("../../../../src/main/handlers/thumbnailHandler.js", () => ({
  generateThumbnailForBook: vi.fn(async () => null),
}));

const runSeriesJob = vi.fn(async (_job: unknown) => ({
  created: 0,
  updated: 0,
  removed: 0,
}));
vi.mock("../../../../src/main/services/seriesAssignment/runner.js", () => ({
  runSeriesJob: (job: unknown) => runSeriesJob(job),
}));

const dbRef: { current: Knex | null } = { current: null };
vi.mock("../../../../src/main/db/index.js", () => ({
  get default() {
    return dbRef.current!;
  },
}));

import { createTestDb } from "../../../../src/main/db/test-utils.js";
import { finalizeDownload } from "../../../../src/main/services/download/finalize.js";

let db: Knex;
let library: string;

beforeAll(async () => {
  db = await createTestDb();
  dbRef.current = db;
  library = await fs.mkdtemp(path.join(os.tmpdir(), "finalize-series-"));
  config.libraryFolders = [library];
});

afterAll(async () => {
  await db.destroy();
  await fs.rm(library, { recursive: true, force: true });
});

it("다운로드로 새로 들어온 책만 시리즈 감지에 넘긴다", async () => {
  const download = path.join(library, "달빛 여관 3");
  await fs.mkdir(download);
  await fs.writeFile(path.join(download, "001.jpg"), "fake-image-bytes");

  await finalizeDownload(download);

  const book = await db("Book").where("path", download).first();
  expect(runSeriesJob.mock.calls).toEqual([
    [{ type: "assign", bookIds: [book.id] }],
  ]);

  // 같은 작품을 다시 받으면 이미 있는 책이다
  runSeriesJob.mockClear();
  await finalizeDownload(download);
  expect(runSeriesJob).not.toHaveBeenCalled();
});

it("시리즈 감지가 실패해도 다운로드는 끝난 것으로 본다", async () => {
  runSeriesJob.mockRejectedValueOnce(new Error("워커 실패"));
  const download = path.join(library, "달빛 여관 4");
  await fs.mkdir(download);
  await fs.writeFile(path.join(download, "001.jpg"), "fake-image-bytes");

  await expect(finalizeDownload(download)).resolves.toBeUndefined();
});
