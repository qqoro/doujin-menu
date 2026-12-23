import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  JobFinishedEvent,
  JobStatus,
  LibraryScanProgress,
} from "../../../src/types/ipc.js";

const sent = vi.hoisted(() => [] as { channel: string; payload: unknown }[]);
vi.mock("../../../src/main/utils/broadcast.js", () => ({
  broadcast: (channel: string, payload: unknown) => {
    sent.push({ channel, payload });
  },
}));

// 오프라인 권수 조회만 쓴다
vi.mock("../../../src/main/db/index.js", () => ({
  default: () => {
    const query = {
      where: () => query,
      count: () => query,
      first: async () => ({ count: 7 }),
    };
    return query;
  },
}));

interface ScanCall {
  path: string;
  force: boolean;
  report: (progress: Partial<LibraryScanProgress>) => void;
  finish: (result?: Partial<ScanResult>) => void;
  fail: (error: Error) => void;
}
interface ScanResult {
  processed: number;
  added: number;
  updated: number;
  deleted: number;
  offline: boolean;
}

const calls = vi.hoisted(() => [] as ScanCall[]);
vi.mock("../../../src/main/services/bookScan/libraryScan.js", () => ({
  scanDirectory: (
    folderPath: string,
    options: {
      force?: boolean;
      onProgress?: (progress: LibraryScanProgress) => void;
    },
  ) =>
    new Promise((resolve, reject) => {
      calls.push({
        path: folderPath,
        force: options.force ?? false,
        report: (progress) =>
          options.onProgress?.({
            folderPath,
            phase: "scanning",
            progress: 0,
            currentFile: null,
            processedCount: 0,
            totalCount: 0,
            addedCount: 0,
            updatedCount: 0,
            deletedCount: 0,
            ...progress,
          }),
        finish: (result = {}) =>
          resolve({
            processed: 0,
            added: 0,
            updated: 0,
            deleted: 0,
            offline: false,
            foundPaths: new Set(),
            ...result,
          }),
        fail: reject,
      });
    }),
}));

import {
  requestScan,
  resetScanJobForTest,
  whenScanIdle,
} from "../../../src/main/services/bookScan/scanJob.js";
import {
  getJobStatus,
  resetJobRegistryForTest,
} from "../../../src/main/services/jobRegistry.js";

/** 대기 중인 마이크로태스크를 모두 흘려보낸다 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const finishedEvents = () =>
  sent
    .filter((item) => item.channel === "job-finished")
    .map((item) => item.payload as JobFinishedEvent);

const lastStatus = () =>
  sent.filter((item) => item.channel === "job-status-changed").at(-1)
    ?.payload as JobStatus;

describe("스캔 대기열", () => {
  beforeEach(() => {
    resetScanJobForTest();
    resetJobRegistryForTest();
    sent.length = 0;
    calls.length = 0;
  });

  it("whenScanIdle은 도는 중에 줄 선 폴더까지 끝나야 풀린다", async () => {
    let idle = false;
    requestScan(["A"]);
    void whenScanIdle().then(() => (idle = true));
    await settle();
    requestScan(["B"]);

    calls[0].finish();
    await settle();
    expect(idle).toBe(false);

    calls[1].finish();
    await settle();
    expect(idle).toBe(true);
  });

  it("whenScanIdle은 스캔이 없으면 바로 풀린다", async () => {
    await expect(whenScanIdle()).resolves.toBeUndefined();
  });

  it("폴더를 순서대로 하나씩 스캔하고 한 번만 끝났다고 알린다", async () => {
    requestScan(["A", "B"]);
    await settle();

    expect(calls.map((call) => call.path)).toEqual(["A"]);
    expect(getJobStatus().scan).toMatchObject({
      folderIndex: 1,
      folderCount: 2,
      folderPath: "A",
    });

    calls[0].finish({ processed: 3, added: 2 });
    await settle();

    expect(calls.map((call) => call.path)).toEqual(["A", "B"]);
    expect(getJobStatus().scan).toMatchObject({
      folderIndex: 2,
      folderCount: 2,
      folderPath: "B",
      addedCount: 2,
    });
    expect(finishedEvents()).toEqual([]);

    calls[1].finish({ processed: 4, added: 1, deleted: 1 });
    await settle();

    expect(getJobStatus().scan).toBeNull();
    expect(finishedEvents()).toEqual([
      {
        kind: "scan",
        ok: true,
        result: {
          processed: 7,
          added: 3,
          updated: 0,
          deleted: 1,
          offlineFolders: [],
          failedFolders: [],
        },
      },
    ]);
    expect(sent.some((item) => item.channel === "books-updated")).toBe(true);
  });

  it("도는 중에 온 요청은 거절하지 않고 뒤에 이어 붙인다", async () => {
    requestScan(["A"]);
    await settle();

    requestScan(["B"]);

    expect(lastStatus().scan).toMatchObject({ folderIndex: 1, folderCount: 2 });

    calls[0].finish();
    await settle();
    expect(calls.map((call) => call.path)).toEqual(["A", "B"]);
  });

  it("이미 대기 중이거나 스캔 중인 폴더는 다시 넣지 않는다", async () => {
    requestScan(["A", "B"]);
    await settle();

    requestScan(["A", "B"]);

    expect(getJobStatus().scan?.folderCount).toBe(2);
  });

  it("강제 재스캔은 대기 중인 같은 폴더를 강제로 바꾸고, 스캔 중인 폴더는 다시 넣는다", async () => {
    requestScan(["A", "B"]);
    await settle();

    requestScan(["A", "B"], { force: true });

    expect(getJobStatus().scan?.folderCount).toBe(3);
    calls[0].finish();
    await settle();
    calls[1].finish();
    await settle();
    expect(calls.map((call) => [call.path, call.force])).toEqual([
      ["A", false],
      ["B", true],
      ["A", true],
    ]);
  });

  it("한 폴더가 실패해도 나머지를 계속 스캔하고 실패한 폴더를 모아 알린다", async () => {
    requestScan(["A", "B"]);
    await settle();

    calls[0].fail(new Error("읽기 실패"));
    await settle();
    calls[1].finish({ added: 1 });
    await settle();

    expect(finishedEvents()[0]).toMatchObject({
      ok: true,
      result: { added: 1, failedFolders: ["A"] },
    });
  });

  it("접근할 수 없는 폴더는 오프라인 권수와 함께 알린다", async () => {
    requestScan(["A"]);
    await settle();

    calls[0].finish({ offline: true });
    await settle();

    expect(finishedEvents()[0]).toMatchObject({
      result: { offlineFolders: [{ path: "A", offlineCount: 7 }] },
    });
  });

  it("폴더별 완료 알림은 화면에 내보내지 않는다", async () => {
    requestScan(["A"]);
    await settle();

    calls[0].report({ phase: "completed", progress: 100 });

    expect(getJobStatus().scan?.phase).toBe("counting");
  });

  it("끝난 뒤의 요청은 새 작업으로 시작한다", async () => {
    requestScan(["A"]);
    await settle();
    calls[0].finish();
    await settle();

    requestScan(["A"]);
    await settle();

    expect(calls).toHaveLength(2);
    expect(getJobStatus().scan).toMatchObject({
      folderIndex: 1,
      folderCount: 1,
    });
  });
});
