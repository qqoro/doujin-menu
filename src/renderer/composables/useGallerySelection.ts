import {
  addEntries,
  clampRange,
  collectRange,
  orderedGalleries,
  RANGE_LIMIT,
  removeIds,
  resolveClickAction,
  toggleEntry,
  type GalleryChunk,
  type SelectionEntry,
  type SelectionMap,
} from "@/lib/gallerySelection";
import { chunksForRange } from "@/lib/virtualList";
import type { GalleryDto } from "../../types/ipc";
import { computed, ref, shallowRef } from "vue";
import { toast } from "vue-sonner";

export interface GallerySelectionOptions {
  chunkSize: number;
  /** 화면에 없는 청크까지 불러온다. 범위에는 스크롤로 건너뛴 구간이 섞여 있다 */
  loadChunks: (chunkIndexes: number[]) => Promise<GalleryChunk[]>;
  /** 지금 화면에 있는 카드를 고를 수 있는지 */
  isSelectable: (gallery: GalleryDto) => boolean;
  /** 범위로 잡힌 항목 중 고를 수 있는 것만 남긴다. 화면 밖 작품은 보유 여부를 따로 물어야 한다 */
  filterSelectable: (entries: SelectionEntry[]) => Promise<SelectionEntry[]>;
}

/**
 * 다운로더의 다중 선택 상태.
 *
 * "선택 모드"라는 별도 상태는 없다. 하나라도 골라져 있으면 선택 중이다.
 */
export function useGallerySelection(options: GallerySelectionOptions) {
  // 갤러리 객체까지 깊게 반응형으로 만들 이유가 없어 Map을 통째로 갈아끼운다
  const entries = shallowRef<SelectionMap>(new Map());

  /**
   * Shift 범위의 기준 카드. 인덱스만 들면 안 된다 — 차단 태그를 바꾸거나 구독
   * 폴링이 돌면 같은 인덱스가 다른 작품을 가리켜서, id로 그 자리에 그대로 있는지
   * 확인할 수 있어야 한다.
   */
  const anchor = ref<{ index: number; id: number } | null>(null);

  /**
   * 선택이 비워질 때마다 올린다. 범위를 불러오는 사이에 검색이 바뀌면 그 응답은
   * 옛 목록의 것이라 버려야 한다.
   */
  let epoch = 0;
  const isRangeLoading = ref(false);

  const count = computed(() => entries.value.size);
  const isSelecting = computed(() => count.value > 0);
  const isSelected = (id: number) => entries.value.has(id);

  const toggle = (entry: SelectionEntry) => {
    entries.value = toggleEntry(entries.value, entry);
    anchor.value = { index: entry.index, id: entry.gallery.id };
  };

  const remove = (ids: readonly number[]) => {
    entries.value = removeIds(entries.value, ids);
  };

  const clear = () => {
    epoch += 1;
    entries.value = new Map();
    anchor.value = null;
  };

  /**
   * 기준 카드부터 누른 카드까지 고른다. 기준 카드는 그대로 둬서 Shift를 다시
   * 눌러 범위를 넓힐 수 있다.
   */
  const selectRange = async (target: SelectionEntry) => {
    const from = anchor.value;
    if (!from || isRangeLoading.value) return;

    const { start, end, truncated } = clampRange(from.index, target.index);
    const startedAt = epoch;
    isRangeLoading.value = true;
    try {
      const chunks = await options.loadChunks(
        chunksForRange(start, end, options.chunkSize),
      );
      if (startedAt !== epoch) return;

      const range = collectRange(chunks, start, end, options.chunkSize);

      const anchorStillThere = range.some(
        (entry) => entry.index === from.index && entry.gallery.id === from.id,
      );
      if (!anchorStillThere) {
        anchor.value = null;
        if (options.isSelectable(target.gallery)) toggle(target);
        return;
      }

      const selectable = await options.filterSelectable(range);
      if (startedAt !== epoch) return;
      entries.value = addEntries(entries.value, selectable);

      if (truncated) {
        toast.warning(
          `범위 선택은 한 번에 ${RANGE_LIMIT.toLocaleString("ko-KR")}개까지입니다.`,
        );
      }
    } catch (err) {
      if (startedAt !== epoch) return;
      toast.error("범위를 불러오지 못했습니다.", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      isRangeLoading.value = false;
    }
  };

  /** 선택 의도로 카드를 눌렀을 때. `range`는 Shift를 누른 채였는지 */
  const click = (entry: SelectionEntry, range: boolean) => {
    const action = resolveClickAction({
      range,
      hasAnchor: anchor.value !== null,
      selectable: options.isSelectable(entry.gallery),
    });

    if (action === "toggle") toggle(entry);
    else if (action === "range") return selectRange(entry);
  };

  /** 목록 순서대로 정렬한 선택 항목 */
  const ordered = () => orderedGalleries(entries.value);

  return {
    entries,
    count,
    isSelecting,
    isSelected,
    isRangeLoading,
    click,
    remove,
    clear,
    ordered,
  };
}
