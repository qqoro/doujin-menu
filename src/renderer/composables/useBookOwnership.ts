import { ipcRenderer } from "@/api";
import { BOOK_OWNERSHIP_KEY } from "@/lib/galleryStatus";
import { useGalleryStatusStore } from "@/store/galleryStatusStore";
import { keepPreviousData, useQuery } from "@tanstack/vue-query";
import { computed, toValue, type MaybeRefOrGetter } from "vue";

/**
 * 갤러리 id들의 라이브러리 보유 여부. 화면에 있는 id를 모아 한 번에 묻는다.
 * 카드마다 따로 물으면 한 화면에 IPC 왕복이 카드 수만큼 생긴다.
 */
export function useBookOwnership(ids: MaybeRefOrGetter<number[]>) {
  const statusStore = useGalleryStatusStore();
  const idList = computed(() => toValue(ids));

  const { data } = useQuery({
    queryKey: [BOOK_OWNERSHIP_KEY, idList],
    // id가 늘 때마다 키가 바뀌므로, 응답 전까지 앞 결과를 들고 있어야 보유 배지가
    // 깜빡이지 않는다
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const result = await ipcRenderer.invoke(
        "check-books-exist-by-hitomi-ids",
        idList.value,
      );
      return result.success ? (result.data ?? {}) : {};
    },
    enabled: computed(() => idList.value.length > 0),
    staleTime: 30 * 1000,
  });

  const resolveBookId = (galleryId: number): number | null => {
    if (galleryId in statusStore.bookIdOverrides) {
      return statusStore.bookIdOverrides[galleryId];
    }
    return data.value?.[galleryId] ?? null;
  };

  return { resolveBookId };
}
