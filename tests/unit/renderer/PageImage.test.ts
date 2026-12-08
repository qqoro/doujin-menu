// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, reactive, type App } from "vue";
import PageImage from "../../../src/renderer/components/common/PageImage.vue";

interface Props {
  src: string | null;
  retries?: number;
  placeholderClass?: string;
  ratio?: number;
  lazy?: boolean;
}

describe("PageImage", () => {
  let app: App | null = null;

  const mount = (initial: Props, attrs: Record<string, unknown> = {}) => {
    document.body.innerHTML = "";
    const host = document.createElement("div");
    document.body.appendChild(host);

    const state = reactive({ ...initial });
    app = createApp({ render: () => h(PageImage, { ...state, ...attrs }) });
    app.mount(host);

    const image = () => host.querySelector("img") as HTMLImageElement;
    return { state, image, host };
  };

  const fire = async (image: HTMLImageElement, type: "load" | "error") => {
    image.dispatchEvent(new Event(type));
    await nextTick();
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    vi.useRealTimers();
  });

  it("루트가 img 하나라 넘겨준 클래스와 속성이 그대로 붙는다", () => {
    const { host } = mount(
      { src: "doujin-menu://1/0" },
      { class: "w-full", "data-page-num": 1 },
    );

    expect(host.children).toHaveLength(1);
    const image = host.children[0] as HTMLImageElement;
    expect(image.tagName).toBe("IMG");
    expect(image.classList.contains("w-full")).toBe(true);
    expect(image.getAttribute("data-page-num")).toBe("1");
  });

  it("금방 뜨는 페이지에는 스켈레톤을 그리지 않는다", async () => {
    const { image } = mount({ src: "doujin-menu://1/0" });

    vi.advanceTimersByTime(100);
    await fire(image(), "load");
    vi.advanceTimersByTime(1000);
    await nextTick();

    expect(image().classList.contains("page-image-waiting")).toBe(false);
  });

  it("늦게 뜨는 페이지에는 스켈레톤을 그렸다가 뜨면 걷는다", async () => {
    const { image } = mount({ src: "doujin-menu://hitomi/1/0" });

    vi.advanceTimersByTime(200);
    await nextTick();
    expect(image().classList.contains("page-image-waiting")).toBe(true);

    await fire(image(), "load");
    expect(image().classList.contains("page-image-waiting")).toBe(false);
  });

  it("자리 클래스는 그림이 뜨기 전에만 붙는다", async () => {
    const { image } = mount({
      src: "doujin-menu://1/0",
      placeholderClass: "h-full",
    });
    expect(image().classList.contains("h-full")).toBe(true);

    await fire(image(), "load");
    expect(image().classList.contains("h-full")).toBe(false);
  });

  it("다음 장을 받는 동안에는 앞 장이 남아 있으므로 자리 클래스를 다시 붙이지 않는다", async () => {
    const { state, image } = mount({
      src: "doujin-menu://1/0",
      placeholderClass: "h-full",
    });
    await fire(image(), "load");

    state.src = "doujin-menu://1/1";
    await nextTick();
    vi.advanceTimersByTime(200);
    await nextTick();

    expect(image().classList.contains("h-full")).toBe(false);
    expect(image().classList.contains("page-image-waiting")).toBe(true);
  });

  it("재시도 횟수가 0이면 실패해도 주소를 바꾸지 않는다", async () => {
    const { image } = mount({ src: "doujin-menu://1/0" });

    await fire(image(), "error");
    vi.advanceTimersByTime(60_000);
    await nextTick();

    expect(image().getAttribute("src")).toBe("doujin-menu://1/0");
    expect(image().classList.contains("page-image-waiting")).toBe(false);
  });

  it("실패하면 간격을 두고 주소를 바꿔 다시 받는다", async () => {
    const { image } = mount({
      src: "doujin-menu://hitomi/1/0",
      retries: Infinity,
      placeholderClass: "h-full",
    });

    await fire(image(), "error");
    expect(image().classList.contains("page-image-waiting")).toBe(true);
    expect(image().classList.contains("h-full")).toBe(true);
    expect(image().getAttribute("src")).toBe("doujin-menu://hitomi/1/0");

    vi.advanceTimersByTime(1000);
    await nextTick();
    expect(image().getAttribute("src")).toBe(
      "doujin-menu://hitomi/1/0?retry=1",
    );

    await fire(image(), "error");
    vi.advanceTimersByTime(2000);
    await nextTick();
    expect(image().getAttribute("src")).toBe(
      "doujin-menu://hitomi/1/0?retry=2",
    );

    await fire(image(), "load");
    expect(image().classList.contains("page-image-waiting")).toBe(false);
  });

  it("정해진 횟수를 다 쓰면 재시도를 멈춘다", async () => {
    const { image } = mount({ src: "doujin-menu://hitomi/1/0", retries: 1 });

    await fire(image(), "error");
    vi.advanceTimersByTime(1000);
    await nextTick();
    await fire(image(), "error");
    vi.advanceTimersByTime(60_000);
    await nextTick();

    expect(image().getAttribute("src")).toBe(
      "doujin-menu://hitomi/1/0?retry=1",
    );
    expect(image().classList.contains("page-image-waiting")).toBe(false);
  });

  it("주소가 바뀌면 재시도 횟수를 처음부터 센다", async () => {
    const { state, image } = mount({
      src: "doujin-menu://hitomi/1/0",
      retries: Infinity,
    });
    await fire(image(), "error");
    vi.advanceTimersByTime(1000);
    await nextTick();

    state.src = "doujin-menu://hitomi/1/1";
    await nextTick();

    expect(image().getAttribute("src")).toBe("doujin-menu://hitomi/1/1");
  });

  it("비율을 주면 자리 비율로 걸고, lazy면 지연 로딩을 건다", () => {
    const { image } = mount({
      src: "doujin-menu://hitomi/1/0",
      ratio: 0.5,
      lazy: true,
    });

    expect(image().style.aspectRatio).toBe("auto 0.5");
    expect(image().getAttribute("loading")).toBe("lazy");
  });

  it("기다리는 동안에만 스켈레톤을 페이지 비율로 잘라낸다", async () => {
    const { image } = mount({ src: "doujin-menu://hitomi/1/0", ratio: 0.5 });
    expect(image().style.maskImage).toBe("");

    vi.advanceTimersByTime(150);
    await nextTick();
    expect(image().style.maskImage).toContain("viewBox='0 0 500 1000'");

    await fire(image(), "load");
    expect(image().style.maskImage).toBe("");
  });
});
