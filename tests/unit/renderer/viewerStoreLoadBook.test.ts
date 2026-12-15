import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeBook {
  pages: number;
  savedPage: number;
}

const books = new Map<number, FakeBook>();
const savedCalls: { bookId: number; currentPage: number }[] = [];
const tagsOf = new Map<number, string[]>();
/** 책별 페이지 목록 응답을 붙잡아 두는 문. 없으면 바로 응답한다 */
const gates = new Map<number, Promise<void>>();

const invoke = vi.fn(async (channel: string, arg: unknown) => {
  if (channel === "get-book-page-paths") {
    const id = arg as number;
    await gates.get(id);
    const book = books.get(id)!;
    return {
      success: true,
      data: Array.from({ length: book.pages }, (_, i) => `/p/${id}/${i}`),
      title: `책 ${id}`,
      is_favorite: false,
    };
  }
  if (channel === "get-book-current-page") {
    return { success: true, currentPage: books.get(arg as number)!.savedPage };
  }
  if (channel === "update-book-current-page") {
    const call = arg as { bookId: number; currentPage: number };
    savedCalls.push({ ...call });
    books.get(call.bookId)!.savedPage = call.currentPage;
    return { success: true };
  }
  return { success: true };
});

vi.mock("@/api", () => ({
  ipcRenderer: { invoke: (...args: [string, unknown]) => invoke(...args) },
  getBook: vi.fn(async (id: number) => ({
    tags: (tagsOf.get(id) ?? []).map((name) => ({ name })),
  })),
  setWindowTitle: vi.fn(),
}));

// 주소의 쿼리만 흉내 낸다. replace는 실제 라우터처럼 쿼리를 통째로 바꾼다
const route = { value: { query: {} as Record<string, string> } };
vi.mock("vue-router", () => ({
  useRouter: () => ({
    currentRoute: route,
    replace: ({ query }: { query?: Record<string, string> }) => {
      route.value.query = query ?? {};
    },
  }),
}));

// 스토어의 토스트·자동 넘김 타이머가 window를 쓴다
vi.stubGlobal("window", globalThis);

import { useViewerStore } from "../../../src/renderer/store/viewerStore";

/** 문을 세우고, 여는 함수를 돌려준다 */
const holdPagePaths = (id: number) => {
  let open!: () => void;
  gates.set(id, new Promise<void>((resolve) => (open = resolve)));
  return open;
};

beforeEach(() => {
  setActivePinia(createPinia());
  books.clear();
  gates.clear();
  tagsOf.clear();
  route.value.query = {};
  savedCalls.length = 0;
  invoke.mockClear();
});

describe("viewerStore.loadBook", () => {
  it("로딩 중에 다음 책으로 또 넘겨도 이전 책 페이지를 새 책에 저장하지 않는다", async () => {
    books.set(1, { pages: 200, savedPage: 120 });
    books.set(2, { pages: 30, savedPage: 7 });
    books.set(3, { pages: 50, savedPage: 9 });
    const store = useViewerStore();
    await store.loadBook(1);
    expect(store.currentPage).toBe(120);

    const openSecond = holdPagePaths(2);
    const second = store.loadBook(2);
    await vi.waitFor(() => expect(store.bookId).toBe(2));
    // 2번 책이 아직 로딩 중일 때 3번 책으로 넘긴다
    const third = store.loadBook(3);
    openSecond();
    await Promise.all([second, third]);

    expect(savedCalls).not.toContainEqual({ bookId: 2, currentPage: 120 });
    expect(savedCalls).not.toContainEqual({ bookId: 3, currentPage: 120 });
    expect(books.get(2)!.savedPage).toBe(7);
    expect(store.bookId).toBe(3);
    expect(store.totalPages).toBe(50);
    expect(store.currentPage).toBe(9);
  });

  it("늦게 온 이전 책 응답이 지금 책 화면을 덮지 않는다", async () => {
    books.set(1, { pages: 200, savedPage: 1 });
    books.set(2, { pages: 30, savedPage: 1 });
    books.set(3, { pages: 50, savedPage: 1 });
    const store = useViewerStore();
    await store.loadBook(1);

    const openSecond = holdPagePaths(2);
    const second = store.loadBook(2);
    await store.loadBook(3);
    // 3번 책이 다 열린 뒤에야 2번 책 응답이 도착한다
    openSecond();
    await second;

    expect(store.bookId).toBe(3);
    expect(store.totalPages).toBe(50);
    expect(store.pagePaths[0]).toContain("/p/3/");
  });

  it("웹툰 태그 책을 지나온 뒤 더블 페이지 설정이 돌아온다", async () => {
    books.set(1, { pages: 30, savedPage: 1 });
    books.set(2, { pages: 30, savedPage: 1 });
    tagsOf.set(1, ["webtoon"]);
    const store = useViewerStore();
    store.viewerDoublePageView = true;

    await store.loadBook(1);
    expect(store.readingMode).toBe("webtoon");
    expect(store.viewerDoublePageView).toBe(false);

    await store.loadBook(2);
    expect(store.readingMode).toBe("ltr");
    expect(store.viewerDoublePageView).toBe(true);
  });

  it("페이지를 넘겨도 주소의 filter가 남는다", async () => {
    books.set(1, { pages: 30, savedPage: 1 });
    const store = useViewerStore();
    await store.loadBook(1, { sortBy: "title", sortOrder: "desc" });

    store.goToPage(5);

    expect(route.value.query.page).toBe("5");
    expect(JSON.parse(route.value.query.filter)).toEqual({
      sortBy: "title",
      sortOrder: "desc",
    });
    expect(store.filterParams).toEqual({ sortBy: "title", sortOrder: "desc" });
  });

  it("마지막 페이지에서 더 넘기려 하면 자동 넘김이 멈춘다", async () => {
    books.set(1, { pages: 3, savedPage: 3 });
    const store = useViewerStore();
    await store.loadBook(1);
    store.isAutoPlay = true;

    store.nextPage();

    expect(store.currentPage).toBe(3);
    expect(store.isAutoPlay).toBe(false);
  });

  it("저장된 페이지가 쪽수보다 크면 마지막 페이지로 연다", async () => {
    books.set(1, { pages: 30, savedPage: 120 });
    const store = useViewerStore();

    await store.loadBook(1);

    expect(store.currentPage).toBe(30);
  });
});
