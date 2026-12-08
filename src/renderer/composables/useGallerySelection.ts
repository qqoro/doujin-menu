import {
  addEntries,
  orderedGalleries,
  removeIds,
  toggleEntry,
  type SelectionEntry,
  type SelectionMap,
} from "@/lib/gallerySelection";
import { computed, ref, shallowRef } from "vue";

/**
 * 다운로더의 다중 선택 상태.
 *
 * "선택 모드"라는 별도 상태는 없다. 하나라도 골라져 있으면 선택 중이다.
 */
export function useGallerySelection() {
  // 갤러리 객체까지 깊게 반응형으로 만들 이유가 없어 Map을 통째로 갈아끼운다
  const entries = shallowRef<SelectionMap>(new Map());

  /**
   * Shift 범위의 기준 카드. 인덱스만 들면 안 된다 — 차단 태그를 바꾸거나 구독
   * 폴링이 돌면 같은 인덱스가 다른 작품을 가리켜서, id로 그 자리에 그대로 있는지
   * 확인할 수 있어야 한다.
   */
  const anchor = ref<{ index: number; id: number } | null>(null);

  const count = computed(() => entries.value.size);
  const isSelecting = computed(() => count.value > 0);
  const isSelected = (id: number) => entries.value.has(id);

  const toggle = (entry: SelectionEntry) => {
    entries.value = toggleEntry(entries.value, entry);
    anchor.value = { index: entry.index, id: entry.gallery.id };
  };

  /** 범위로 더한다. 기준 카드는 그대로 둬서 Shift를 다시 눌러 범위를 넓힐 수 있다 */
  const addMany = (list: readonly SelectionEntry[]) => {
    entries.value = addEntries(entries.value, list);
  };

  const remove = (ids: readonly number[]) => {
    entries.value = removeIds(entries.value, ids);
  };

  const clear = () => {
    entries.value = new Map();
    anchor.value = null;
  };

  const resetAnchor = () => {
    anchor.value = null;
  };

  /** 목록 순서대로 정렬한 선택 항목 */
  const ordered = () => orderedGalleries(entries.value);

  return {
    entries,
    anchor,
    count,
    isSelecting,
    isSelected,
    toggle,
    addMany,
    remove,
    clear,
    resetAnchor,
    ordered,
  };
}
