import { nextTick } from "vue";

export interface WebtoonPageBox {
  pageNum: number;
  top: number;
  height: number;
}

export interface WebtoonViewport {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  /** 100이 원래 크기 */
  zoomLevel: number;
}

/** 화면 맨 위에 걸친 페이지로 인정하는 여유 (px) */
const TOP_TOLERANCE = 10;
const BOTTOM_TOLERANCE = 5;

/**
 * 스크롤 위치에서 지금 보고 있는 페이지를 구한다.
 *
 * 컨테이너에 걸린 zoom은 scrollTop에는 반영되지만 이미지의 offsetTop에는 반영되지
 * 않는다. 환산하지 않고 비교하면 확대 시 엉뚱한 페이지가 잡히고, 그 값에서 다음
 * 페이지 이동이 시작돼 키보드로 넘길수록 점점 튄다.
 */
export const pageAtScroll = (
  viewport: WebtoonViewport,
  pages: readonly WebtoonPageBox[],
  totalPages: number,
): number => {
  // 마지막 장이 화면보다 짧으면 맨 위에 걸리지 않아 끝에 닿은 것으로 판정한다
  if (
    viewport.scrollTop + viewport.clientHeight >=
    viewport.scrollHeight - BOTTOM_TOLERANCE
  ) {
    return totalPages;
  }

  const top = viewport.scrollTop / (viewport.zoomLevel / 100);
  const page = pages.find(
    (box) => box.top <= top + TOP_TOLERANCE && box.top + box.height > top,
  );
  return page?.pageNum ?? 1;
};

/**
 * 웹툰 모드의 스크롤 영역과 그 안의 페이지 이미지.
 *
 * 뷰어 화면이 붙이고, 스토어의 페이지 이동·자동 스크롤이 같은 것을 통해 움직인다.
 */
export function createWebtoonScroller() {
  let container: HTMLElement | null = null;
  let images: HTMLElement[] = [];

  const pageNumOf = (image: HTMLElement) =>
    Number(image.getAttribute("data-page-num"));

  return {
    attach(element: HTMLElement | null) {
      container = element;
    },

    setImages(elements: HTMLElement[]) {
      images = elements;
    },

    clearImages() {
      images = [];
    },

    /** 스크롤 영역이 없으면 null */
    currentPage(zoomLevel: number, totalPages: number): number | null {
      if (!container) return null;
      return pageAtScroll(
        {
          scrollTop: container.scrollTop,
          clientHeight: container.clientHeight,
          scrollHeight: container.scrollHeight,
          zoomLevel,
        },
        images.map((image) => ({
          pageNum: pageNumOf(image),
          top: image.offsetTop,
          height: image.offsetHeight,
        })),
        totalPages,
      );
    },

    scrollToPage(pageNum: number) {
      const image = images.find((el) => pageNumOf(el) === pageNum);
      void nextTick(() => {
        image?.scrollIntoView({ behavior: "instant", block: "start" });
      });
    },

    /** 화면 높이의 `ratio`배만큼 부드럽게 내린다 */
    scrollByViewport(ratio: number) {
      container?.scrollBy({
        top: container.clientHeight * ratio,
        behavior: "smooth",
      });
    },

    scrollToTop() {
      if (container) container.scrollTop = 0;
    },

    /** 끌어서 옮긴다. 가로로 넘치는 건 확대했을 때뿐이다 */
    panBy(deltaX: number, deltaY: number) {
      if (!container) return;
      container.scrollLeft -= deltaX;
      container.scrollTop -= deltaY;
    },
  };
}

export type WebtoonScroller = ReturnType<typeof createWebtoonScroller>;
