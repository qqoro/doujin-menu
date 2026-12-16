import * as api from "@/api";
import { flattenPages, formatUnifiedTotal } from "@/lib/unifiedSearch";
import { useDownloaderSessionStore } from "@/store/downloaderSessionStore";
import { useInfiniteQuery, useQuery } from "@tanstack/vue-query";
import { storeToRefs } from "pinia";
import { computed } from "vue";

/** 통합 검색 캐시의 키 접두사. 차단 태그가 바뀌면 이 키 전체를 되돌린다 */
export const UNIFIED_SEARCH_KEY = "unified-search";

export const EHENTAI_STATUS_KEY = "ehentai-status";

/** 쿠키 저장 여부 */
export function useEhentaiCookieStatus() {
  const { data, isPending } = useQuery({
    queryKey: [EHENTAI_STATUS_KEY],
    queryFn: api.getEhentaiStatus,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
  });

  return {
    hasCookie: computed(() => data.value?.hasCookie ?? false),
    isChecking: isPending,
  };
}

/**
 * EX가 켜졌을 때의 검색 결과(EX만, 또는 hitomi와 섞은 목록). 툴바(건수)와 목록이
 * 각자 불러도 쿼리 키가 같아 요청은 한 번만 나간다.
 */
export function useUnifiedSearch() {
  const { sources, unifiedSearch } = storeToRefs(useDownloaderSessionStore());
  const { hasCookie, isChecking } = useEhentaiCookieStatus();

  const isSearched = computed(() => unifiedSearch.value.key > 0);

  const query = useInfiniteQuery({
    queryKey: computed(() => [
      UNIFIED_SEARCH_KEY,
      unifiedSearch.value.key,
      unifiedSearch.value.query,
      unifiedSearch.value.language,
      unifiedSearch.value.seek,
      unifiedSearch.value.includeHitomi,
    ]),
    queryFn: ({ pageParam }) => {
      const { query, language, seek, includeHitomi } = unifiedSearch.value;
      return api.searchUnified({
        query,
        language,
        cursor: pageParam,
        seek: pageParam ? null : seek,
        includeHitomi,
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: computed(
      () => sources.value.ex && hasCookie.value && isSearched.value,
    ),
    // 다시 받으면 불러 둔 페이지 수만큼 EX에 요청이 나간다
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const items = computed(() => flattenPages(query.data.value?.pages ?? []));

  const totalLabel = computed(() =>
    formatUnifiedTotal(query.data.value?.pages[0]?.totalText ?? null),
  );

  return {
    hasCookie,
    isChecking,
    isSearched,
    items,
    totalLabel,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
    fetchNextPage: query.fetchNextPage,
    refetch: query.refetch,
  };
}
