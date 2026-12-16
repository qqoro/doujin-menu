// @vitest-environment jsdom
/**
 * 썸네일을 먼저 보여 주고 큰 이미지가 오면 바꾸는지. jsdom은 이미지를 받지 않으므로
 * 전역 Image를 가짜로 바꿔 load·error를 직접 일으킨다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, reactive } from "vue";
import UpgradingImage from "../../../src/renderer/components/common/UpgradingImage.vue";

class FakeImage {
  static created: FakeImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = "";
  constructor() {
    FakeImage.created.push(this);
  }
}

const latest = () => FakeImage.created[FakeImage.created.length - 1];

const mount = (initial: { thumb: string; full: string }) => {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const state = reactive({ ...initial });
  const app = createApp({
    render: () => h(UpgradingImage, { thumb: state.thumb, full: state.full }),
  });
  app.mount(host);
  const src = () => host.querySelector("img")?.getAttribute("src");
  return { state, src, unmount: () => app.unmount() };
};

beforeEach(() => {
  FakeImage.created = [];
  vi.stubGlobal("Image", FakeImage);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("UpgradingImage", () => {
  it("썸네일을 먼저 보여 주고 큰 이미지가 오면 바꾼다", async () => {
    const { src } = mount({ thumb: "t/1", full: "f/1" });
    expect(src()).toBe("t/1");
    expect(latest().src).toBe("f/1");

    latest().onload?.();
    await nextTick();
    expect(src()).toBe("f/1");
  });

  it("페이지를 넘기면 그 장의 썸네일로 돌아가고 앞 장의 늦은 응답은 버린다", async () => {
    const { state, src } = mount({ thumb: "t/1", full: "f/1" });
    const first = latest();

    state.thumb = "t/2";
    state.full = "f/2";
    await nextTick();
    first.onload?.();
    await nextTick();

    expect(src()).toBe("t/2");
    expect(latest().src).toBe("f/2");
  });

  it("큰 이미지를 못 받으면 다시 시도하고, 끝내 실패하면 썸네일이 남는다", async () => {
    const { src } = mount({ thumb: "t/1", full: "f/1" });

    for (let attempt = 0; attempt < 3; attempt++) {
      latest().onerror?.();
      await vi.runOnlyPendingTimersAsync();
    }
    expect(latest().src).toBe("f/1?retry=3");

    latest().onerror?.();
    await vi.runOnlyPendingTimersAsync();
    expect(FakeImage.created).toHaveLength(4);
    expect(src()).toBe("t/1");
  });
});
