import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobStatus } from "../../../src/types/ipc.js";

const sent = vi.hoisted(() => [] as { channel: string; payload: unknown }[]);
vi.mock("../../../src/main/utils/broadcast.js", () => ({
  broadcast: (channel: string, payload: unknown) => {
    sent.push({ channel, payload });
  },
}));

import {
  getJobStatus,
  isJobRunning,
  resetJobRegistryForTest,
  startJob,
} from "../../../src/main/services/jobRegistry.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const statuses = () =>
  sent
    .filter((item) => item.channel === "job-status-changed")
    .map((item) => item.payload as JobStatus);

const finished = () =>
  sent.filter((item) => item.channel === "job-finished").map((i) => i.payload);

describe("작업 상태 저장소", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetJobRegistryForTest();
    sent.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("시작하면 바로 돌아오고 첫 상태를 알린다", () => {
    const gate = deferred<{ hashedCount: number }>();

    const started = startJob(
      "coverHash",
      { total: 0, current: 0 },
      () => gate.promise,
    );

    expect(started.started).toBe(true);
    expect(getJobStatus().coverHash).toEqual({ total: 0, current: 0 });
    expect(statuses()).toHaveLength(1);
  });

  it("같은 종류가 돌고 있으면 새로 시작하지 않는다", () => {
    const gate = deferred<{ hashedCount: number }>();
    startJob("coverHash", { total: 0, current: 0 }, () => gate.promise);
    const second = vi.fn(async () => ({ hashedCount: 0 }));

    const result = startJob("coverHash", { total: 0, current: 0 }, second);

    expect(result).toEqual({ started: false, reason: "busy" });
    expect(second).not.toHaveBeenCalled();
  });

  it("종류가 다르면 동시에 돈다", () => {
    const gate = deferred<{ hashedCount: number }>();
    startJob("coverHash", { total: 0, current: 0 }, () => gate.promise);

    const other = startJob(
      "infoGeneration",
      { total: 0, current: 0, message: "" },
      () => new Promise(() => {}),
    );

    expect(other.started).toBe(true);
    expect(isJobRunning("coverHash")).toBe(true);
    expect(isJobRunning("infoGeneration")).toBe(true);
  });

  it("잦은 갱신은 간격마다 한 번만 보내되 마지막 값은 빠뜨리지 않는다", () => {
    startJob("coverHash", { total: 10, current: 0 }, (ctx) => {
      for (let current = 1; current <= 5; current++) ctx.update({ current });
      return new Promise(() => {});
    });

    // 시작 알림 하나뿐이고 갱신은 아직 나가지 않았다
    expect(statuses()).toHaveLength(1);
    expect(getJobStatus().coverHash?.current).toBe(5);

    vi.advanceTimersByTime(100);

    expect(statuses()).toHaveLength(2);
    expect(statuses()[1].coverHash?.current).toBe(5);
  });

  it("immediate 갱신은 간격을 기다리지 않는다", () => {
    startJob("coverHash", { total: 0, current: 0 }, (ctx) => {
      ctx.update({ total: 30 }, { immediate: true });
      return new Promise(() => {});
    });

    expect(statuses().map((status) => status.coverHash?.total)).toEqual([
      0, 30,
    ]);
  });

  it("끝나면 상태를 비우고 결과를 알린다", async () => {
    const started = startJob(
      "coverHash",
      { total: 0, current: 0 },
      async () => ({
        hashedCount: 3,
      }),
    );

    if (started.started) await started.done;

    expect(getJobStatus().coverHash).toBeNull();
    expect(statuses().at(-1)?.coverHash).toBeNull();
    expect(finished()).toEqual([
      { kind: "coverHash", ok: true, result: { hashedCount: 3 } },
    ]);
  });

  it("실패해도 상태를 비우고, 다음 작업을 시작할 수 있다", async () => {
    const started = startJob(
      "coverHash",
      { total: 0, current: 0 },
      async () => {
        throw new Error("디스크 오류");
      },
    );
    if (started.started) await started.done;

    expect(finished()).toEqual([
      { kind: "coverHash", ok: false, error: "디스크 오류" },
    ]);
    expect(
      startJob("coverHash", { total: 0, current: 0 }, async () => ({
        hashedCount: 0,
      })).started,
    ).toBe(true);
  });
});
