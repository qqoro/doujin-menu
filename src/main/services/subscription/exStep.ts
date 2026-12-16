/**
 * 구독 하나의 EX 쪽 확인. 네트워크와 DB는 주입받는다.
 *
 * 히토미 쪽과 같은 것을 찾도록 태그만 쓰고 제목 단어는 버린다. 히토미 id와 EX gid는
 * 같은 번호 공간이라 워터마크(last_seen_id)를 같이 쓴다.
 */
import type { GalleryDto } from "../../../types/ipc.js";
import type { EhSearchPage } from "../ehentai/parse.js";
import { toEhSearch } from "../ehentai/query.js";
import { filterBlacklisted } from "../ehentai/search.js";

/** 구독 하나가 한 사이클에 넘겨 보는 EX 검색 페이지 수 (25건씩) */
export const EX_MAX_PAGES = 4;

export interface ExSubscriptionSource {
  /** 쿠키가 있고 EX 쉬는 중이 아닐 때만 true */
  isAvailable(): boolean;
  searchPage(request: {
    fSearch: string;
    fCats: number;
    cursor: string | null;
  }): Promise<EhSearchPage>;
  /** gdata로 작품 정보를 받는다 */
  fetchDetails(
    entries: { gid: number; token: string }[],
  ): Promise<GalleryDto[]>;
  /** 이미 받아 둔 작품 정보 */
  known(gid: number): GalleryDto | null;
}

/** 제목 단어(콜론 없는 항목)를 버린다. 언어 태그는 검색어 안에 이미 들어 있다 */
export const toTagOnlyQuery = (query: string): string =>
  query
    .trim()
    .split(/\s+/)
    .filter((term) => term.replace(/^-/, "").indexOf(":") > 0)
    .join(" ");

/**
 * 구독 검색어로 EX를 최신순으로 넘겨 보며 히토미 집합에 없는 작품을 모은다.
 *
 * - 워터마크 이하의 gid가 나온 페이지에서 멈춘다. 최대 maxPages 페이지
 * - 워터마크가 없으면(기준선 잡기) 첫 페이지만 본다
 * - 차단 태그는 받은 뒤 거른다(히토미 쪽은 음성 태그로 붙이지만 EX는 검색어 길이 제한이 있다)
 *
 * EX가 표현할 수 없는 검색어(지원하지 않는 type: 등)면 빈 배열이다.
 */
export const collectExOnly = async ({
  query,
  lastSeenId,
  hitomiIds,
  blacklist,
  source,
  maxPages = EX_MAX_PAGES,
}: {
  query: string;
  lastSeenId: number | null;
  hitomiIds: ReadonlySet<number>;
  blacklist: string[];
  source: ExSubscriptionSource;
  maxPages?: number;
}): Promise<GalleryDto[]> => {
  const tagQuery = toTagOnlyQuery(query);
  if (!tagQuery) return [];
  const translated = toEhSearch(tagQuery);
  if (!translated.ok) return [];

  const found = new Map<number, string>();
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const result = await source.searchPage({
      fSearch: translated.fSearch,
      fCats: translated.fCats,
      cursor,
    });
    for (const { gid, token } of result.entries) {
      if (!hitomiIds.has(gid) && !found.has(gid)) found.set(gid, token);
    }

    const last = result.entries.at(-1);
    if (lastSeenId === null || !last || last.gid <= lastSeenId) break;
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }

  const details: GalleryDto[] = [];
  const missing: { gid: number; token: string }[] = [];
  for (const [gid, token] of found) {
    const known = source.known(gid);
    if (known) details.push(known);
    else missing.push({ gid, token });
  }
  if (missing.length > 0) {
    details.push(...(await source.fetchDetails(missing)));
  }

  return filterBlacklisted(details, blacklist, tagQuery);
};
