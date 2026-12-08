import { describe, expect, it } from "vitest";
import {
  addEntries,
  clampRange,
  collectRange,
  orderedGalleries,
  removeIds,
  resolveClickAction,
  toggleEntry,
  type SelectionEntry,
} from "../../../src/renderer/lib/gallerySelection";
import type { GalleryDto } from "../../../src/types/ipc";

const gallery = (id: number): GalleryDto =>
  ({ id, title: { display: `작품 ${id}` } }) as GalleryDto;

const entry = (index: number, id = index + 1000): SelectionEntry => ({
  index,
  gallery: gallery(id),
});

describe("toggleEntry", () => {
  it("없으면 넣고 있으면 뺀다", () => {
    const added = toggleEntry(new Map(), entry(3));
    expect([...added.keys()]).toEqual([1003]);

    const removed = toggleEntry(added, entry(3));
    expect(removed.size).toBe(0);
  });

  it("원본 Map을 고치지 않는다", () => {
    const original = new Map<number, SelectionEntry>();
    toggleEntry(original, entry(1));
    expect(original.size).toBe(0);
  });
});

describe("addEntries", () => {
  it("이미 있는 항목은 그대로 두고 새 항목만 더한다", () => {
    const base = toggleEntry(new Map(), entry(1));
    const next = addEntries(base, [entry(1), entry(2), entry(3)]);
    expect([...next.keys()]).toEqual([1001, 1002, 1003]);
  });
});

describe("removeIds", () => {
  it("해당 id만 뺀다", () => {
    const base = addEntries(new Map(), [entry(1), entry(2), entry(3)]);
    expect([...removeIds(base, [1002]).keys()]).toEqual([1001, 1003]);
  });

  it("뺄 게 없으면 같은 Map을 돌려준다", () => {
    const base = addEntries(new Map(), [entry(1)]);
    expect(removeIds(base, [9999])).toBe(base);
    expect(removeIds(base, [])).toBe(base);
  });
});

describe("orderedGalleries", () => {
  it("고른 순서가 아니라 목록 순서로 돌려준다", () => {
    const base = addEntries(new Map(), [entry(40), entry(2), entry(17)]);
    expect(orderedGalleries(base).map((g) => g.id)).toEqual([1002, 1017, 1040]);
  });
});

describe("clampRange", () => {
  it("방향과 무관하게 작은 쪽이 start다", () => {
    expect(clampRange(5, 9, 300)).toEqual({
      start: 5,
      end: 9,
      truncated: false,
    });
    expect(clampRange(9, 5, 300)).toEqual({
      start: 5,
      end: 9,
      truncated: false,
    });
  });

  it("상한을 넘으면 기준 카드 쪽에서부터 상한만큼만 남긴다", () => {
    expect(clampRange(10, 1000, 300)).toEqual({
      start: 10,
      end: 309,
      truncated: true,
    });
    expect(clampRange(1000, 10, 300)).toEqual({
      start: 701,
      end: 1000,
      truncated: true,
    });
  });

  it("정확히 상한이면 자르지 않는다", () => {
    expect(clampRange(0, 299, 300)).toEqual({
      start: 0,
      end: 299,
      truncated: false,
    });
  });
});

describe("collectRange", () => {
  const chunk = (chunkIndex: number, ids: number[]) => ({
    chunkIndex,
    galleries: ids.map(gallery),
  });

  it("청크 경계를 넘는 범위를 절대 인덱스와 함께 모은다", () => {
    const chunks = [chunk(0, [1, 2, 3]), chunk(1, [4, 5, 6])];
    const entries = collectRange(chunks, 1, 4, 3);
    expect(entries.map((e) => [e.index, e.gallery.id])).toEqual([
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
    ]);
  });

  it("상세 조회가 빠져 짧아진 청크는 있는 만큼만 센다", () => {
    // 화면의 galleryByIndex와 같은 규칙이어야 눈에 보이는 범위와 맞는다
    const chunks = [chunk(0, [1, 2]), chunk(1, [4, 5, 6])];
    const entries = collectRange(chunks, 0, 5, 3);
    expect(entries.map((e) => e.index)).toEqual([0, 1, 3, 4, 5]);
  });
});

describe("resolveClickAction", () => {
  it("Shift이고 기준 카드가 있으면 범위다", () => {
    expect(
      resolveClickAction({ range: true, hasAnchor: true, selectable: true }),
    ).toBe("range");
  });

  it("범위의 끝은 선택할 수 없는 카드여도 된다", () => {
    expect(
      resolveClickAction({ range: true, hasAnchor: true, selectable: false }),
    ).toBe("range");
  });

  it("기준 카드가 없는 Shift는 그냥 토글이다", () => {
    expect(
      resolveClickAction({ range: true, hasAnchor: false, selectable: true }),
    ).toBe("toggle");
  });

  it("선택할 수 없는 카드는 무시한다", () => {
    expect(
      resolveClickAction({ range: false, hasAnchor: true, selectable: false }),
    ).toBe("ignore");
    expect(
      resolveClickAction({ range: true, hasAnchor: false, selectable: false }),
    ).toBe("ignore");
  });
});
