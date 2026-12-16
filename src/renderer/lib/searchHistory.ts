/**
 * 다운로더 검색 기록(뒤로·앞으로). DOM을 모르는 순수 함수다.
 */

import type { DownloaderPopularity } from "@/store/downloaderSessionStore";
import { sameSources, type DownloaderSources } from "./unifiedSearch";

export interface SearchHistoryEntry {
  /** 입력창에 있던 검색어. 언어는 따로 들고 있다가 조회할 때 붙인다 */
  query: string;
  language: string;
  popularity: DownloaderPopularity;
  sources: DownloaderSources;
  /** EX 날짜 이동 값. EX가 꺼져 있으면 늘 null */
  seek: string | null;
  /**
   * EX 검색에 쓴 조회 키. 돌아갈 때 같은 키를 쓰면 캐시가 남아 있는 동안
   * 다시 받지 않는다. EX가 꺼진 검색은 null
   */
  unifiedKey: number | null;
  /** 떠날 때 보고 있던 위치. 아직 떠난 적이 없으면 null */
  position: { page: number; index: number } | null;
}

export interface SearchHistory {
  entries: SearchHistoryEntry[];
  /** 지금 보는 검색. 기록이 비었으면 -1 */
  index: number;
}

export const MAX_SEARCH_HISTORY = 50;

export const EMPTY_SEARCH_HISTORY: SearchHistory = { entries: [], index: -1 };

const isSameSearch = (a: SearchHistoryEntry, b: SearchHistoryEntry) =>
  a.query === b.query &&
  a.language === b.language &&
  a.popularity === b.popularity &&
  sameSources(a.sources, b.sources) &&
  a.seek === b.seek;

/** 브라우저처럼, 뒤로 간 상태에서 새로 검색하면 앞쪽 기록은 버린다 */
export const pushSearch = (
  history: SearchHistory,
  next: SearchHistoryEntry,
): SearchHistory => {
  const current = history.entries[history.index];
  if (current && isSameSearch(current, next)) {
    // 같은 검색을 다시 하면 새 조회 키로 받는다. 돌아올 때도 그 결과를 봐야 한다
    if (current.unifiedKey === next.unifiedKey) return history;
    const entries = [...history.entries];
    entries[history.index] = { ...current, unifiedKey: next.unifiedKey };
    return { entries, index: history.index };
  }

  const entries = [...history.entries.slice(0, history.index + 1), next].slice(
    -MAX_SEARCH_HISTORY,
  );
  return { entries, index: entries.length - 1 };
};

export const canStepSearch = (history: SearchHistory, delta: number) => {
  const target = history.index + delta;
  return history.index >= 0 && target >= 0 && target < history.entries.length;
};

export const stepSearch = (
  history: SearchHistory,
  delta: number,
): SearchHistory | null =>
  canStepSearch(history, delta)
    ? { entries: history.entries, index: history.index + delta }
    : null;

export const withPosition = (
  history: SearchHistory,
  position: SearchHistoryEntry["position"],
): SearchHistory => {
  const current = history.entries[history.index];
  if (!current || !position) return history;

  const entries = [...history.entries];
  entries[history.index] = { ...current, position };
  return { entries, index: history.index };
};
