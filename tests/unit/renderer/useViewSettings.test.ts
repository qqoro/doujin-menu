// @vitest-environment jsdom
import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createApp,
  defineComponent,
  h,
  KeepAlive,
  reactive,
  ref,
  type App,
  type Ref,
} from "vue";

const invoke = vi.fn();
vi.mock("@/api", () => ({
  ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args) },
}));

const route = reactive({ path: "/page" });
vi.mock("vue-router", () => ({ useRoute: () => route }));

import { useViewSettings } from "../../../src/renderer/composables/useViewSettings";

type Saved = {
  sortBy: string;
  sortOrder: "asc" | "desc";
  viewMode: "grid" | "list";
};

describe("useViewSettings", () => {
  let app: App | null = null;
  let queryClient: QueryClient;
  let stored: Saved;
  let sortBy: Ref<string>;
  let showPage: Ref<boolean>;
  const restore = vi.fn();

  const savedSorts = () =>
    invoke.mock.calls
      .filter(([channel]) => channel === "set-config")
      .map(([, payload]) => (payload as { value: Saved }).value.sortBy);

  const settle = () => vi.advanceTimersByTimeAsync(0);

  const mount = async (options: { debounce?: number }) => {
    const Page = defineComponent({
      name: "Page",
      setup() {
        sortBy = ref("name");
        useViewSettings("seriesViewSettings", {
          ...options,
          restore: (saved) => {
            restore(saved);
            sortBy.value = saved.sortBy;
          },
          current: () => ({
            sortBy: sortBy.value,
            sortOrder: "asc",
            viewMode: "grid",
          }),
        });
        return () => h("div");
      },
    });
    const Other = () => h("span");

    showPage = ref(true);
    app = createApp(() =>
      h(KeepAlive, null, () => h(showPage.value ? Page : Other)),
    );
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    app.use(VueQueryPlugin, { queryClient });
    app.mount(document.createElement("div"));
    await settle();
    await settle();
  };

  const leave = async () => {
    showPage.value = false;
    await settle();
  };
  const comeBack = async () => {
    showPage.value = true;
    await settle();
    await settle();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    route.path = "/page";
    stored = { sortBy: "created_at", sortOrder: "asc", viewMode: "grid" };
    restore.mockClear();
    invoke.mockReset();
    invoke.mockImplementation(async (channel: string, payload?: unknown) => {
      if (channel === "get-config") return { seriesViewSettings: stored };
      if (channel === "set-config") {
        stored = (payload as { value: Saved }).value;
        return { success: true };
      }
      return undefined;
    });
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    vi.useRealTimers();
  });

  it("저장된 값을 되살리고, 그 대입은 다시 저장하지 않는다", async () => {
    await mount({ debounce: 1000 });
    await vi.advanceTimersByTimeAsync(1000);

    expect(sortBy.value).toBe("created_at");
    expect(savedSorts()).toEqual([]);
  });

  it("되살린 뒤의 변경은 바로 저장한다", async () => {
    await mount({});

    sortBy.value = "book_count";
    await settle();

    expect(invoke).toHaveBeenCalledWith("set-config", {
      key: "seriesViewSettings",
      value: { sortBy: "book_count", sortOrder: "asc", viewMode: "grid" },
    });
  });

  it("debounce를 주면 그 시간이 지난 뒤 마지막 값만 저장한다", async () => {
    await mount({ debounce: 1000 });

    sortBy.value = "book_count";
    await vi.advanceTimersByTimeAsync(500);
    sortBy.value = "confidence_score";
    await vi.advanceTimersByTimeAsync(999);
    expect(savedSorts()).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(savedSorts()).toEqual(["confidence_score"]);
  });

  it("저장을 기다리는 사이 화면을 떠나면 그 순간 저장한다", async () => {
    await mount({ debounce: 1000 });

    sortBy.value = "book_count";
    await settle();
    await leave();

    expect(savedSorts()).toEqual(["book_count"]);

    // 미뤄 둔 저장이 뒤늦게 한 번 더 나가지 않는다
    await vi.advanceTimersByTimeAsync(1000);
    expect(savedSorts()).toEqual(["book_count"]);
  });

  it("돌아왔을 때 설정을 다시 읽지 않고, 이후 변경은 다시 저장한다", async () => {
    await mount({ debounce: 1000 });
    restore.mockClear();

    sortBy.value = "book_count";
    await settle();
    await leave();
    await comeBack();

    expect(restore).not.toHaveBeenCalled();
    expect(sortBy.value).toBe("book_count");

    sortBy.value = "name";
    await vi.advanceTimersByTimeAsync(1000);
    expect(savedSorts()).toEqual(["book_count", "name"]);
  });

  it("화면이 사라질 때도 기다리던 저장을 내보낸다", async () => {
    await mount({ debounce: 1000 });

    sortBy.value = "book_count";
    await settle();
    app?.unmount();
    app = null;
    await settle();

    expect(savedSorts()).toEqual(["book_count"]);
  });

  it("저장 응답을 기다리지 않고 캐시의 설정부터 바꾼다", async () => {
    await mount({});
    // 저장이 끝나지 않는 상황
    invoke.mockImplementation((channel: string) =>
      channel === "set-config" ? new Promise(() => {}) : undefined,
    );

    sortBy.value = "book_count";
    await settle();

    expect(
      queryClient.getQueryData<{ seriesViewSettings: Saved }>(["config"])
        ?.seriesViewSettings.sortBy,
    ).toBe("book_count");
  });

  it("떠나 있는 동안 바뀐 값은 저장하지 않는다", async () => {
    await mount({});

    await leave();
    sortBy.value = "book_count";
    await settle();

    expect(savedSorts()).toEqual([]);
  });

  it("다른 화면 주소로 넘어간 순간 섞여 든 값은 저장하지 않는다", async () => {
    await mount({ debounce: 1000 });

    sortBy.value = "book_count";
    await settle();
    // 화면이 바뀌기 직전, 다음 화면의 주소 쿼리가 이 화면 상태에 들어온 상황
    route.path = "/other";
    sortBy.value = "name";
    await settle();
    await leave();

    expect(savedSorts()).toEqual(["book_count"]);
  });
});
