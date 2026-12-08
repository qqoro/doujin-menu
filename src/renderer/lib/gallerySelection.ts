/**
 * 다운로더 다중 선택의 순수 계산. DOM도 IPC도 모른다.
 */

import type { GalleryDto } from "@/../types/ipc";

/**
 * Shift 범위 선택이 한 번에 잡는 최대 개수.
 *
 * 범위 안의 안 불러온 구간은 그 자리에서 상세를 조회하는데, 상세는 작품마다
 * 네트워크 요청이 한 번씩 나간다. "N번째로 이동"으로 건너뛴 뒤 Shift를 누르면
 * 범위가 수만 건이 될 수 있어 여기서 끊는다.
 */
export const RANGE_LIMIT = 300;

export interface SelectionEntry {
  /** 전체 결과 기준 절대 인덱스. 큐에 넣는 순서를 목록 순서와 맞추는 데 쓴다 */
  index: number;
  gallery: GalleryDto;
}

/** 갤러리 id → 선택 항목. 화면에서 사라진 카드도 큐에 넣을 수 있게 갤러리를 통째로 든다 */
export type SelectionMap = ReadonlyMap<number, SelectionEntry>;

export const toggleEntry = (
  map: SelectionMap,
  entry: SelectionEntry,
): Map<number, SelectionEntry> => {
  const next = new Map(map);
  if (!next.delete(entry.gallery.id)) next.set(entry.gallery.id, entry);
  return next;
};

export const addEntries = (
  map: SelectionMap,
  entries: readonly SelectionEntry[],
): Map<number, SelectionEntry> => {
  const next = new Map(map);
  for (const entry of entries) {
    if (!next.has(entry.gallery.id)) next.set(entry.gallery.id, entry);
  }
  return next;
};

/** 뺄 게 없으면 받은 Map을 그대로 돌려준다. 참조가 바뀌면 카드가 전부 다시 그려진다 */
export const removeIds = (
  map: SelectionMap,
  ids: readonly number[],
): SelectionMap => {
  if (!ids.some((id) => map.has(id))) return map;

  const next = new Map(map);
  for (const id of ids) next.delete(id);
  return next;
};

/** 목록에 보이는 순서대로. 고른 순서로 넣으면 큐가 뒤죽박죽이 된다 */
export const orderedGalleries = (map: SelectionMap): GalleryDto[] =>
  [...map.values()]
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.gallery);

/**
 * 기준 카드와 누른 카드 사이의 범위. 상한을 넘으면 기준 카드 쪽에서부터 남긴다 —
 * 사용자가 먼저 찍은 쪽이 의도가 분명한 쪽이다.
 */
export const clampRange = (
  anchor: number,
  target: number,
  limit: number = RANGE_LIMIT,
): { start: number; end: number; truncated: boolean } => {
  const start = Math.min(anchor, target);
  const end = Math.max(anchor, target);
  if (end - start + 1 <= limit) return { start, end, truncated: false };

  return anchor <= target
    ? { start, end: start + limit - 1, truncated: true }
    : { start: end - limit + 1, end, truncated: true };
};

export interface GalleryChunk {
  chunkIndex: number;
  galleries: GalleryDto[];
}

/**
 * 청크들에서 [start, end] 범위의 항목을 모은다.
 *
 * 인덱스 규칙은 화면의 `galleryByIndex`와 같아야 한다. 상세 조회에 실패한 작품은
 * 청크에서 빠져 뒤 항목이 앞으로 당겨지는데, 여기서 다르게 세면 화면에 보이는
 * 범위와 실제로 잡히는 범위가 어긋난다.
 */
export const collectRange = (
  chunks: readonly GalleryChunk[],
  start: number,
  end: number,
  chunkSize: number,
): SelectionEntry[] => {
  const entries: SelectionEntry[] = [];
  for (const chunk of chunks) {
    chunk.galleries.forEach((gallery, i) => {
      const index = chunk.chunkIndex * chunkSize + i;
      if (index >= start && index <= end) entries.push({ index, gallery });
    });
  }
  return entries.sort((a, b) => a.index - b.index);
};

export type ClickAction = "range" | "toggle" | "ignore";

/**
 * 선택 의도로 누른 카드에 할 일.
 *
 * 범위의 끝은 선택할 수 없는 카드(보유중 등)여도 된다. 그 카드만 빠지고 사이의
 * 카드는 잡힌다.
 */
export const resolveClickAction = ({
  range,
  hasAnchor,
  selectable,
}: {
  range: boolean;
  hasAnchor: boolean;
  selectable: boolean;
}): ClickAction => {
  if (range && hasAnchor) return "range";
  return selectable ? "toggle" : "ignore";
};
