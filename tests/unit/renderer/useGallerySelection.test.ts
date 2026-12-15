import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GalleryDto } from "../../../src/types/ipc";

const toast = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));

import { useGallerySelection } from "../../../src/renderer/composables/useGallerySelection";
import {
  RANGE_LIMIT,
  type GalleryChunk,
  type SelectionEntry,
} from "../../../src/renderer/lib/gallerySelection";

const CHUNK = 30;

const gallery = (id: number): GalleryDto =>
  ({ id, title: { display: `작품 ${id}` } }) as GalleryDto;

/** 인덱스 i의 작품 id는 1000 + i */
const entry = (index: number): SelectionEntry => ({
  index,
  gallery: gallery(1000 + index),
});

const chunk = (chunkIndex: number, idOffset = 1000): GalleryChunk => ({
  chunkIndex,
  galleries: Array.from({ length: CHUNK }, (_, i) =>
    gallery(idOffset + chunkIndex * CHUNK + i),
  ),
});

const setup = (
  overrides: Partial<Parameters<typeof useGallerySelection>[0]> = {},
) => {
  const loadChunks = vi.fn(async (indexes: number[]) =>
    indexes.map((i) => chunk(i)),
  );
  const selection = useGallerySelection({
    chunkSize: CHUNK,
    loadChunks,
    isSelectable: () => true,
    filterSelectable: async (entries) => entries,
    ...overrides,
  });
  const ids = () => [...selection.entries.value.keys()].sort((a, b) => a - b);
  return { selection, loadChunks, ids };
};

beforeEach(() => {
  toast.warning.mockClear();
  toast.error.mockClear();
});

describe("useGallerySelection", () => {
  it("누르면 고르고 다시 누르면 뺀다", () => {
    const { selection, ids } = setup();
    selection.click(entry(3), false);
    expect(ids()).toEqual([1003]);
    expect(selection.isSelecting.value).toBe(true);

    selection.click(entry(3), false);
    expect(ids()).toEqual([]);
    expect(selection.isSelecting.value).toBe(false);
  });

  it("고를 수 없는 카드는 눌러도 무시한다", () => {
    const { selection, ids } = setup({ isSelectable: () => false });
    selection.click(entry(3), false);
    expect(ids()).toEqual([]);
  });

  it("기준 카드 없이 Shift로 누르면 그 카드만 고른다", async () => {
    const { selection, loadChunks, ids } = setup();
    await selection.click(entry(5), true);
    expect(ids()).toEqual([1005]);
    expect(loadChunks).not.toHaveBeenCalled();
  });

  it("범위는 화면에 없는 청크까지 불러와 채운다", async () => {
    const { selection, loadChunks, ids } = setup();
    selection.click(entry(28), false);
    await selection.click(entry(62), true);

    expect(loadChunks).toHaveBeenCalledWith([0, 1, 2]);
    expect(ids()).toEqual(Array.from({ length: 35 }, (_, i) => 1028 + i));
    expect(selection.isRangeLoading.value).toBe(false);
  });

  it("거꾸로 눌러도 같은 범위가 잡히고, 기준 카드가 남아 범위를 넓힐 수 있다", async () => {
    const { selection, ids } = setup();
    selection.click(entry(10), false);
    await selection.click(entry(7), true);
    expect(ids()).toEqual([1007, 1008, 1009, 1010]);

    await selection.click(entry(12), true);
    expect(ids()).toEqual([1007, 1008, 1009, 1010, 1011, 1012]);
  });

  it("범위 안에서 고를 수 없는 작품은 빠진다", async () => {
    const { selection, ids } = setup({
      filterSelectable: async (entries) =>
        entries.filter((e) => e.gallery.id !== 1002),
    });
    selection.click(entry(0), false);
    await selection.click(entry(4), true);
    expect(ids()).toEqual([1000, 1001, 1003, 1004]);
  });

  it("상한을 넘으면 기준 카드 쪽부터 남기고 알린다", async () => {
    const { selection, ids } = setup();
    selection.click(entry(0), false);
    await selection.click(entry(RANGE_LIMIT + 50), true);

    expect(ids()).toHaveLength(RANGE_LIMIT);
    expect(ids().at(-1)).toBe(1000 + RANGE_LIMIT - 1);
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it("불러오는 사이에 선택을 비우면 그 응답을 버린다", async () => {
    let release!: (chunks: GalleryChunk[]) => void;
    const { selection, ids } = setup({
      loadChunks: () =>
        new Promise<GalleryChunk[]>((resolve) => {
          release = resolve;
        }),
    });
    selection.click(entry(0), false);
    const pending = selection.click(entry(5), true);
    expect(selection.isRangeLoading.value).toBe(true);

    selection.clear();
    release([chunk(0)]);
    await pending;

    expect(ids()).toEqual([]);
    expect(selection.isRangeLoading.value).toBe(false);
  });

  it("보유 여부를 묻는 사이에 선택을 비워도 그 응답을 버린다", async () => {
    let release!: (entries: SelectionEntry[]) => void;
    const { selection, ids } = setup({
      filterSelectable: () =>
        new Promise<SelectionEntry[]>((resolve) => {
          release = resolve;
        }),
    });
    selection.click(entry(0), false);
    const pending = selection.click(entry(5), true);
    await vi.waitFor(() => expect(release).toBeDefined());

    selection.clear();
    release([entry(1), entry(2)]);
    await pending;

    expect(ids()).toEqual([]);
  });

  it("목록이 밀려 기준 카드가 그 자리에 없으면 누른 카드만 고른다", async () => {
    const { selection, ids } = setup({
      // 같은 인덱스가 다른 작품을 가리킨다
      loadChunks: async (indexes) => indexes.map((i) => chunk(i, 5000)),
    });
    selection.click(entry(0), false);
    await selection.click(entry(5), true);
    expect(ids()).toEqual([1000, 1005]);

    // 기준이 누른 카드로 옮겨졌으므로 다음 범위는 거기서 시작한다
    const moved = setup();
    moved.selection.click(entry(0), false);
    await moved.selection.click(entry(2), true);
    expect(moved.ids()).toEqual([1000, 1001, 1002]);
  });

  it("범위를 불러오는 중에는 다른 범위 요청을 받지 않는다", async () => {
    let release!: (chunks: GalleryChunk[]) => void;
    const loadChunks = vi.fn(
      () =>
        new Promise<GalleryChunk[]>((resolve) => {
          release = resolve;
        }),
    );
    const { selection, ids } = setup({ loadChunks });
    selection.click(entry(0), false);
    const first = selection.click(entry(3), true);
    await selection.click(entry(20), true);
    expect(loadChunks).toHaveBeenCalledTimes(1);

    release([chunk(0)]);
    await first;
    expect(ids()).toEqual([1000, 1001, 1002, 1003]);
  });

  it("불러오기에 실패하면 알리고 선택은 그대로 둔다", async () => {
    const { selection, ids } = setup({
      loadChunks: async () => {
        throw new Error("네트워크 오류");
      },
    });
    selection.click(entry(0), false);
    await selection.click(entry(5), true);

    expect(ids()).toEqual([1000]);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(selection.isRangeLoading.value).toBe(false);
  });

  it("remove는 지정한 작품만 빼고, ordered는 목록 순서로 돌려준다", () => {
    const { selection } = setup();
    selection.click(entry(9), false);
    selection.click(entry(2), false);
    selection.click(entry(5), false);
    selection.remove([1005]);

    expect(selection.ordered().map((g) => g.id)).toEqual([1002, 1009]);
  });
});
