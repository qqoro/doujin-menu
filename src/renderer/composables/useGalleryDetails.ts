import { ipcRenderer } from "@/api";
import type { GalleryDto } from "@/../types/ipc";
import { useQuery, useQueryClient } from "@tanstack/vue-query";
import { computed, toValue, type MaybeRefOrGetter } from "vue";

const DETAIL_STALE_TIME = 5 * 60 * 1000;

const detailQueryOptions = (id: number) => ({
  queryKey: ["gallery-details", id] as const,
  queryFn: async () => {
    const result = await ipcRenderer.invoke("get-gallery-details", id);
    if (!result.success || !result.data) {
      throw new Error(result.error || "갤러리 정보를 가져오지 못했습니다.");
    }
    return result.data;
  },
  staleTime: DETAIL_STALE_TIME,
});

/** 갤러리 상세를 캐시를 거쳐 가져오는 함수. 연관 작품·언어판 이동이 같이 쓴다 */
export function useGalleryDetailsFetcher() {
  const queryClient = useQueryClient();
  return (id: number) => queryClient.fetchQuery(detailQueryOptions(id));
}

/** 갤러리 id 하나의 상세. id가 null이거나 `enabled`가 꺼져 있으면 조회하지 않는다 */
export function useGalleryDetails(
  id: MaybeRefOrGetter<number | null>,
  enabled: MaybeRefOrGetter<boolean>,
) {
  return useQuery({
    queryKey: computed(() => ["gallery-details", toValue(id) ?? 0] as const),
    queryFn: () => detailQueryOptions(toValue(id) ?? 0).queryFn(),
    enabled: computed(() => toValue(enabled) && toValue(id) !== null),
    staleTime: DETAIL_STALE_TIME,
    retry: false,
  });
}

/**
 * 갤러리의 연관 작품 상세 목록. 지워진 갤러리처럼 일부가 실패해도 나머지는
 * 보여주고, 전부 실패하면 오류로 본다.
 */
export function useRelatedGalleries(
  gallery: MaybeRefOrGetter<GalleryDto | null | undefined>,
  enabled: MaybeRefOrGetter<boolean>,
) {
  const fetchGalleryDetails = useGalleryDetailsFetcher();
  const relatedIds = computed(() => toValue(gallery)?.relatedIds ?? []);

  return useQuery({
    queryKey: computed(() => ["gallery-related", toValue(gallery)?.id ?? 0]),
    queryFn: async () => {
      const ids = relatedIds.value;
      const results = await Promise.allSettled(ids.map(fetchGalleryDetails));
      const galleries = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      if (ids.length > 0 && galleries.length === 0) {
        throw new Error("연관 작품을 불러오지 못했습니다.");
      }
      return galleries;
    },
    enabled: computed(() => toValue(enabled) && relatedIds.value.length > 0),
    staleTime: DETAIL_STALE_TIME,
    retry: false,
  });
}
