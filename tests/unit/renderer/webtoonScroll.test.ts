// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import {
  createWebtoonScroller,
  pageAtScroll,
  type WebtoonPageBox,
} from "../../../src/renderer/lib/webtoonScroll";

/** 높이 1000짜리 페이지 5장 */
const pages: WebtoonPageBox[] = Array.from({ length: 5 }, (_, i) => ({
  pageNum: i + 1,
  top: i * 1000,
  height: 1000,
}));

const viewport = (scrollTop: number, zoomLevel = 100) => ({
  scrollTop,
  clientHeight: 800,
  scrollHeight: 5000 * (zoomLevel / 100),
  zoomLevel,
});

describe("pageAtScroll", () => {
  it("화면 맨 위에 걸친 페이지를 돌려준다", () => {
    expect(pageAtScroll(viewport(0), pages, 5)).toBe(1);
    expect(pageAtScroll(viewport(999), pages, 5)).toBe(1);
    expect(pageAtScroll(viewport(1000), pages, 5)).toBe(2);
    expect(pageAtScroll(viewport(2500), pages, 5)).toBe(3);
  });

  it("장 사이 여백에 멈추면 바로 아래 장으로 본다", () => {
    // 이미지 사이에 4px 여백이 있어 어느 장에도 걸치지 않는 위치가 생긴다
    const gapped = pages.map((box) => ({ ...box, height: 996 }));
    expect(pageAtScroll(viewport(995), gapped, 5)).toBe(1);
    expect(pageAtScroll(viewport(998), gapped, 5)).toBe(2);
  });

  it("확대 상태에서는 scrollTop을 이미지 좌표로 환산한다", () => {
    // 200%에서 scrollTop 2400은 이미지 좌표 1200 → 2쪽. 환산하지 않으면 3쪽이다
    expect(pageAtScroll(viewport(2400, 200), pages, 5)).toBe(2);
    // 50%에서 scrollTop 1200은 이미지 좌표 2400 → 3쪽. 환산하지 않으면 2쪽이다
    expect(pageAtScroll(viewport(1200, 50), pages, 5)).toBe(3);
  });

  it("끝까지 내리면 마지막 장이다", () => {
    expect(pageAtScroll(viewport(4200), pages, 5)).toBe(5);
    expect(pageAtScroll(viewport(4196), pages, 5)).toBe(5);
    expect(pageAtScroll(viewport(4194), pages, 5)).toBe(5);
    expect(pageAtScroll(viewport(3900), pages, 5)).toBe(4);
  });

  it("이미지가 아직 없으면 1쪽이다", () => {
    expect(
      pageAtScroll(
        {
          scrollTop: 300,
          clientHeight: 800,
          scrollHeight: 5000,
          zoomLevel: 100,
        },
        [],
        5,
      ),
    ).toBe(1);
  });
});

const makeContainer = (scrollTop: number) => {
  const el = document.createElement("div");
  Object.defineProperties(el, {
    clientHeight: { value: 800 },
    scrollHeight: { value: 5000 },
  });
  el.scrollTop = scrollTop;
  el.scrollBy = vi.fn() as unknown as typeof el.scrollBy;
  return el;
};

const makeImages = () =>
  pages.map((box) => {
    const img = document.createElement("img");
    img.setAttribute("data-page-num", String(box.pageNum));
    Object.defineProperties(img, {
      offsetTop: { value: box.top },
      offsetHeight: { value: box.height },
    });
    img.scrollIntoView = vi.fn();
    return img;
  });

describe("createWebtoonScroller", () => {
  it("스크롤 영역이 없으면 아무 일도 하지 않는다", () => {
    const scroller = createWebtoonScroller();
    expect(scroller.currentPage(100, 5)).toBeNull();
    expect(() => {
      scroller.scrollToTop();
      scroller.scrollByViewport(0.7);
      scroller.panBy(10, 10);
      scroller.scrollToPage(3);
    }).not.toThrow();
  });

  it("붙은 영역과 이미지로 현재 페이지를 구한다", () => {
    const scroller = createWebtoonScroller();
    scroller.attach(makeContainer(2400));
    scroller.setImages(makeImages());

    expect(scroller.currentPage(100, 5)).toBe(3);
    expect(scroller.currentPage(200, 5)).toBe(2);
  });

  it("scrollToPage는 다음 틱에 그 장을 맨 위로 올린다", async () => {
    const scroller = createWebtoonScroller();
    const images = makeImages();
    scroller.attach(makeContainer(0));
    scroller.setImages(images);

    scroller.scrollToPage(4);
    expect(images[3].scrollIntoView).not.toHaveBeenCalled();
    await nextTick();
    expect(images[3].scrollIntoView).toHaveBeenCalledWith({
      behavior: "instant",
      block: "start",
    });
    expect(images[2].scrollIntoView).not.toHaveBeenCalled();
  });

  it("이미지를 비우면 페이지 이동이 조용히 무시된다", async () => {
    const scroller = createWebtoonScroller();
    const images = makeImages();
    scroller.setImages(images);
    scroller.clearImages();

    scroller.scrollToPage(2);
    await nextTick();
    expect(images[1].scrollIntoView).not.toHaveBeenCalled();
  });

  it("자동 스크롤은 화면 높이의 비율만큼 내린다", () => {
    const scroller = createWebtoonScroller();
    const container = makeContainer(0);
    scroller.attach(container);

    scroller.scrollByViewport(0.7);
    expect(container.scrollBy).toHaveBeenCalledWith({
      top: 560,
      behavior: "smooth",
    });
  });

  it("맨 위로 되돌리고, 끌면 반대 방향으로 움직인다", () => {
    const scroller = createWebtoonScroller();
    const container = makeContainer(1500);
    container.scrollLeft = 200;
    scroller.attach(container);

    scroller.panBy(30, -100);
    expect(container.scrollTop).toBe(1600);
    expect(container.scrollLeft).toBe(170);

    scroller.scrollToTop();
    expect(container.scrollTop).toBe(0);
  });

  it("영역을 떼면 다시 아무 일도 하지 않는다", () => {
    const scroller = createWebtoonScroller();
    const container = makeContainer(1500);
    scroller.attach(container);
    scroller.attach(null);

    scroller.scrollToTop();
    expect(container.scrollTop).toBe(1500);
    expect(scroller.currentPage(100, 5)).toBeNull();
  });
});
