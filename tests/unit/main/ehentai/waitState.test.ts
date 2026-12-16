import { describe, expect, it, vi } from "vitest";
import type { EhWaitState } from "../../../../src/types/ipc.js";
import { createEhWaitState } from "../../../../src/main/services/ehentai/waitState.js";

const HOUR = 60 * 60 * 1000;

const setup = (saved: EhWaitState = { until: null, reason: null }) => {
  let now = 1_000_000;
  let stored = saved;
  const timers: { fn: () => void; at: number }[] = [];
  const notify = vi.fn();
  const onResume = vi.fn();

  const wait = createEhWaitState({
    read: () => stored,
    write: (state) => {
      stored = state;
    },
    notify,
    now: () => now,
    setTimer: (fn, ms) => {
      const timer = { fn, at: now + ms };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      const index = timers.indexOf(handle as (typeof timers)[number]);
      if (index !== -1) timers.splice(index, 1);
    },
  });
  wait.setResumeListener(onResume);

  const advance = (ms: number) => {
    now += ms;
    for (const timer of [...timers]) {
      if (timer.at <= now) {
        timers.splice(timers.indexOf(timer), 1);
        timer.fn();
      }
    }
  };

  return {
    wait,
    notify,
    onResume,
    advance,
    stored: () => stored,
    now: () => now,
    timers,
  };
};

describe("EX 쉬는 중", () => {
  it("들어가면 저장하고 알린 뒤 시간이 지나면 풀고 재개한다", () => {
    const { wait, notify, onResume, advance, stored, now } = setup();

    wait.enter("limit", HOUR);
    const until = now() + HOUR;

    expect(wait.isWaiting()).toBe(true);
    expect(stored()).toEqual({ until, reason: "limit" });
    expect(notify).toHaveBeenLastCalledWith({ until, reason: "limit" });

    advance(HOUR - 1);
    expect(onResume).not.toHaveBeenCalled();

    advance(1);
    expect(wait.isWaiting()).toBe(false);
    expect(stored()).toEqual({ until: null, reason: null });
    expect(notify).toHaveBeenLastCalledWith({ until: null, reason: null });
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("더 늦게 끝나는 대기가 있으면 짧은 대기로 줄이지 않는다", () => {
    const { wait, now } = setup();
    wait.enter("banned", 5 * HOUR);
    const until = wait.get().until;

    wait.enter("limit", HOUR);

    expect(wait.get()).toEqual({ until, reason: "banned" });
    expect(until).toBe(now() + 5 * HOUR);
  });

  it("다시 한도에 걸리면 한 시간을 새로 기다린다", () => {
    const { wait, advance, now } = setup();
    wait.enter("limit", HOUR);
    advance(30 * 60 * 1000);

    wait.enter("limit", HOUR);

    expect(wait.get().until).toBe(now() + HOUR);
  });

  it("바로 재개하면 타이머를 치우고 재개한다", () => {
    const { wait, onResume, timers } = setup();
    wait.enter("limit", HOUR);

    wait.resumeNow();

    expect(wait.isWaiting()).toBe(false);
    expect(timers).toHaveLength(0);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("앱을 다시 켰을 때 이미 지났으면 바로 재개한다", () => {
    const { wait, onResume, stored } = setup({ until: 10, reason: "limit" });

    wait.restore();

    expect(onResume).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual({ until: null, reason: null });
  });

  it("앱을 다시 켰을 때 남은 시간이 있으면 그만큼만 기다린다", () => {
    const { wait, onResume, advance, now } = setup({
      until: 1_000_000 + 10 * 60 * 1000,
      reason: "banned",
    });

    wait.restore();
    expect(wait.isWaiting()).toBe(true);
    expect(wait.get().reason).toBe("banned");

    advance(10 * 60 * 1000);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(now()).toBe(1_000_000 + 10 * 60 * 1000);
  });

  it("저장된 대기가 없으면 아무것도 하지 않는다", () => {
    const { wait, onResume, notify } = setup();
    wait.restore();
    expect(onResume).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
