import { defineStore } from "pinia";
import { ref } from "vue";
import { EMPTY_SEARCH_HISTORY, type SearchHistory } from "@/lib/searchHistory";
import { DEFAULT_SOURCES, type DownloaderSources } from "@/lib/unifiedSearch";

export type DownloaderTab = "search" | "subscription";
export type DownloaderPopularity = "" | "day" | "week" | "month" | "year";

export interface UnifiedSearchCommit {
  key: number;
  query: string;
  language: string;
  /** EX 날짜 이동 값(YYYY-MM-DD). 없으면 최신부터 */
  seek: string | null;
  /** hitomi도 켜져 있어 두 목록을 섞는지 */
  includeHitomi: boolean;
}

/**
 * 다운로더가 "무엇을 조회 중인지". 창마다 하나다.
 *
 * 뷰어는 Layout 밖의 라우트라 열 때마다 다운로더가 통째로 내려간다. 이 값들이
 * 컴포넌트 안에 있으면 작품을 읽고 돌아왔을 때 검색 전 빈 화면이 되고, 저장돼
 * 있던 스크롤 위치도 되돌릴 목록이 없어 버려진다.
 */
export const useDownloaderSessionStore = defineStore(
  "downloaderSession",
  () => {
    /**
     * 검색 / 구독 탭. 툴바만 갈리고 결과 목록은 두 탭이 공유한다.
     *
     * get-subscription-feed의 응답 모양을 search-galleries와 같게 맞춰 두었기
     * 때문에 (total·generation 포함) 청크·가상 스크롤·좌표계 로직을 그대로 쓴다.
     */
    const activeTab = ref<DownloaderTab>("search");

    /**
     * 검색 실행 번호. 0이면 아직 검색하지 않은 것이다.
     *
     * 조회 캐시의 키라서 창이 떠 있는 동안 되돌아가면 안 된다. 다시 1부터 세면
     * 앞서 다른 검색어로 받아 둔 캐시가 새 검색의 결과로 나온다.
     */
    const searchKey = ref(0);

    /**
     * 검색 버튼을 누른 시점의 조회 조건. 모든 조회는 이것만 읽는다.
     *
     * queryFn이 입력값을 직접 읽으면 검색어가 queryKey에 없는데 값만 바뀌므로,
     * 그 뒤에 새로 페칭되는 청크만 새 검색어로 조회되어 한 화면에 두 검색 결과가
     * 섞인다. queryKey에 검색어를 넣으면 타이핑 한 글자마다 재검색이 되므로,
     * 키에 넣는 대신 버튼을 누른 시점에 값을 못박는다.
     */
    const committedSearch = ref<{
      query: string;
      popularity: DownloaderPopularity;
    }>({ query: "", popularity: "" });

    /** 뒤로·앞으로 이동할 검색 기록. 창을 닫으면 사라진다 */
    const searchHistory = ref<SearchHistory>(EMPTY_SEARCH_HISTORY);

    /** 검색 탭의 소스. 설정(downloaderSources)에서 읽어 와 여기에 둔다 */
    const sources = ref<DownloaderSources>({ ...DEFAULT_SOURCES });

    /**
     * EX가 켜졌을 때의 조회 조건. hitomi 쪽 `committedSearch`와 같은 이유로 검색을
     * 누른 시점에 못박는다. key가 0이면 아직 검색하지 않은 것이고, searchKey처럼
     * 창이 떠 있는 동안 되돌아가면 안 된다.
     */
    const unifiedSearch = ref<UnifiedSearchCommit>({
      key: 0,
      query: "",
      language: "all",
      seek: null,
      includeHitomi: false,
    });

    return {
      activeTab,
      searchKey,
      committedSearch,
      searchHistory,
      sources,
      unifiedSearch,
    };
  },
);
