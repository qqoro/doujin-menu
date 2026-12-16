import { describe, expect, it } from "vitest";
import {
  EMPTY_SEARCH_HISTORY,
  MAX_SEARCH_HISTORY,
  canStepSearch,
  pushSearch,
  stepSearch,
  withPosition,
  type SearchHistory,
  type SearchHistoryEntry,
} from "@/lib/searchHistory";

const entry = (
  query: string,
  overrides: Partial<SearchHistoryEntry> = {},
): SearchHistoryEntry => ({
  query,
  language: "korean",
  popularity: "",
  sources: { hitomi: true, ex: false },
  seek: null,
  unifiedKey: null,
  position: null,
  ...overrides,
});

const historyOf = (...queries: string[]): SearchHistory =>
  queries.reduce((h, q) => pushSearch(h, entry(q)), EMPTY_SEARCH_HISTORY);

describe("검색 기록 쌓기", () => {
  it("빈 기록에 첫 검색을 쌓는다", () => {
    const h = pushSearch(EMPTY_SEARCH_HISTORY, entry("a"));
    expect(h.entries.map((e) => e.query)).toEqual(["a"]);
    expect(h.index).toBe(0);
  });

  it("지금 보는 검색과 조건이 같으면 기록이 그대로다", () => {
    const h = historyOf("a");
    expect(pushSearch(h, entry("a"))).toBe(h);
  });

  it("언어나 인기 범위가 다르면 다른 검색이다", () => {
    const h = historyOf("a");
    expect(pushSearch(h, entry("a", { language: "all" })).index).toBe(1);
    expect(pushSearch(h, entry("a", { popularity: "week" })).index).toBe(1);
  });

  it("소스나 날짜 이동이 다르면 다른 검색이다", () => {
    const h = historyOf("a");
    expect(
      pushSearch(h, entry("a", { sources: { hitomi: true, ex: true } })).index,
    ).toBe(1);
    expect(pushSearch(h, entry("a", { seek: "2025-01-01" })).index).toBe(1);
  });

  it("뒤로 간 상태에서 새로 검색하면 앞쪽 기록은 버린다", () => {
    const back = stepSearch(historyOf("a", "b", "c"), -2)!;
    const h = pushSearch(back, entry("d"));
    expect(h.entries.map((e) => e.query)).toEqual(["a", "d"]);
    expect(h.index).toBe(1);
  });

  it("상한을 넘으면 가장 오래된 것부터 버린다", () => {
    const queries = Array.from(
      { length: MAX_SEARCH_HISTORY + 3 },
      (_, i) => `q${i}`,
    );
    const h = historyOf(...queries);
    expect(h.entries).toHaveLength(MAX_SEARCH_HISTORY);
    expect(h.entries[0].query).toBe("q3");
    expect(h.index).toBe(MAX_SEARCH_HISTORY - 1);
  });
});

describe("검색 기록 이동", () => {
  it("뒤로·앞으로 옮기고 기록 자체는 그대로 둔다", () => {
    const h = historyOf("a", "b", "c");
    const back = stepSearch(h, -1)!;
    expect(back.index).toBe(1);
    expect(back.entries).toBe(h.entries);
    expect(stepSearch(back, 1)!.index).toBe(2);
  });

  it("끝을 넘어가면 null이다", () => {
    const h = historyOf("a", "b");
    expect(stepSearch(h, 1)).toBeNull();
    expect(stepSearch(h, -2)).toBeNull();
    expect(stepSearch(EMPTY_SEARCH_HISTORY, -1)).toBeNull();
  });

  it("갈 수 있는 방향을 알려준다", () => {
    const h = historyOf("a", "b");
    expect(canStepSearch(h, -1)).toBe(true);
    expect(canStepSearch(h, 1)).toBe(false);
    expect(canStepSearch(EMPTY_SEARCH_HISTORY, -1)).toBe(false);
  });
});

describe("스크롤 위치 기록", () => {
  it("지금 보는 검색에만 위치를 남긴다", () => {
    const h = withPosition(historyOf("a", "b"), { page: 1, index: 40 });
    expect(h.entries[0].position).toBeNull();
    expect(h.entries[1].position).toEqual({ page: 1, index: 40 });
  });

  it("위치를 못 읽었거나 기록이 비었으면 그대로다", () => {
    const h = historyOf("a");
    expect(withPosition(h, null)).toBe(h);
    expect(withPosition(EMPTY_SEARCH_HISTORY, { page: 0, index: 0 })).toBe(
      EMPTY_SEARCH_HISTORY,
    );
  });
});
