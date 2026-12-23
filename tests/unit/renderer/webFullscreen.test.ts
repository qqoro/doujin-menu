import { describe, expect, it } from "vitest";
import {
  createWebFullscreen,
  type FullscreenDocument,
} from "@/lib/webFullscreen";

/** 사용자 입력 직후에만 전체 화면을 허용하는 브라우저 흉내 */
const createFakeDocument = ({ enabled = true } = {}) => {
  const listeners = new Map<string, Set<() => void>>();
  const state = { active: false, allowed: true, requests: 0 };

  const doc: FullscreenDocument = {
    fullscreenEnabled: enabled,
    get fullscreenElement() {
      return state.active ? {} : null;
    },
    documentElement: {
      requestFullscreen: async () => {
        state.requests++;
        if (!state.allowed) throw new TypeError("Permissions check failed");
        state.active = true;
      },
    },
    exitFullscreen: async () => {
      state.active = false;
    },
    addEventListener: (type, listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener: (type, listener) => {
      listeners.get(type)?.delete(listener);
    },
  };

  const gesture = async (type: string) => {
    state.allowed = true;
    for (const listener of [...(listeners.get(type) ?? [])]) listener();
    await flush();
  };
  const listenerCount = () =>
    [...listeners.values()].reduce((sum, set) => sum + set.size, 0);

  return { doc, state, gesture, listenerCount };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createWebFullscreen", () => {
  it("켜고 끄고 전환한다", async () => {
    const { doc, state } = createFakeDocument();
    const fullscreen = createWebFullscreen(doc);

    fullscreen.set(true);
    await flush();
    expect(fullscreen.isActive()).toBe(true);

    fullscreen.toggle();
    await flush();
    expect(fullscreen.isActive()).toBe(false);

    fullscreen.toggle();
    await flush();
    expect(state.active).toBe(true);
  });

  it("이미 그 상태면 다시 요청하지 않는다", async () => {
    const { doc, state } = createFakeDocument();
    const fullscreen = createWebFullscreen(doc);

    fullscreen.set(false);
    fullscreen.set(true);
    await flush();
    fullscreen.set(true);
    await flush();

    expect(state.requests).toBe(1);
  });

  it("입력 없이 요청해 거부되면 다음 입력 때 한 번 더 요청한다", async () => {
    const { doc, state, gesture, listenerCount } = createFakeDocument();
    state.allowed = false;
    const fullscreen = createWebFullscreen(doc);

    fullscreen.set(true);
    await flush();
    expect(state.active).toBe(false);

    await gesture("pointerup");
    expect(state.active).toBe(true);
    expect(listenerCount()).toBe(0);
  });

  it("기다리는 동안 꺼 달라고 하면 다음 입력에 켜지 않는다", async () => {
    const { doc, state, gesture, listenerCount } = createFakeDocument();
    state.allowed = false;
    const fullscreen = createWebFullscreen(doc);

    fullscreen.set(true);
    await flush();
    fullscreen.set(false);
    expect(listenerCount()).toBe(0);

    await gesture("keydown");
    expect(state.active).toBe(false);
  });

  it("전체 화면을 지원하지 않는 브라우저에서는 아무것도 하지 않는다", async () => {
    const { doc, state } = createFakeDocument({ enabled: false });
    const fullscreen = createWebFullscreen(doc);

    fullscreen.set(true);
    fullscreen.toggle();
    await flush();

    expect(state.requests).toBe(0);
  });
});
