/**
 * 통합 모드 검색. EX 목록을 바탕으로 하고, 히토미에 같은 id가 있으면 히토미 작품으로 보여 준다.
 *
 * 히토미 id와 EX gid는 같은 번호 공간이라(스파이크에서 확인) id 하나에 카드 하나만 나온다.
 * 순서는 EX가 준 순서(gid 내림차순) 그대로다.
 */
import type { GalleryDto, UnifiedSearchPage } from "../../../types/ipc.js";
import { toEhGalleryDto, type EhGdataEntry } from "./gdata.js";
import { parseSearchPage, type EhSearchEntry } from "./parse.js";
import { toEhSearch } from "./query.js";

const EX_SEARCH_URL = "https://exhentai.org/";

/** 히토미 상세 조회를 동시에 몇 개까지 보낼지 */
const HITOMI_LOOKUP_CONCURRENCY = 6;

export interface UnifiedSearchRequest {
  query: string;
  language: string;
  cursor?: string | null;
  seek?: string | null;
}

export interface UnifiedSearchDeps {
  getHtml(url: string): Promise<string>;
  fetchGdata(list: EhSearchEntry[]): Promise<EhGdataEntry[]>;
  /** 히토미에 없거나 조회에 실패하면 null */
  lookupHitomi(gid: number): Promise<GalleryDto | null>;
  rememberToken(gid: number, token: string): void;
  blacklist: string[];
}

/** 렌더러의 withLanguage와 같은 규칙. 검색어에 language:가 이미 있으면 덮어쓰지 않는다 */
export const applyLanguage = (language: string, query: string): string => {
  const trimmed = query.trim();
  if (!language || language === "all") return trimmed;
  const hasLanguage = trimmed
    .split(/\s+/)
    .some((term) => term.toLowerCase().startsWith("language:"));
  if (hasLanguage) return trimmed;
  return trimmed ? `language:${language} ${trimmed}` : `language:${language}`;
};

export const buildEhSearchUrl = ({
  fSearch,
  fCats,
  cursor,
  seek,
}: {
  fSearch: string;
  fCats: number;
  cursor?: string | null;
  seek?: string | null;
}): string => {
  const params = [`f_search=${encodeURIComponent(fSearch)}`];
  if (fCats) params.push(`f_cats=${fCats}`);
  // 커서가 있으면 이미 날짜 이동 뒤의 다음 페이지다
  if (cursor) params.push(`next=${encodeURIComponent(cursor)}`);
  else if (seek) params.push(`seek=${encodeURIComponent(seek)}`);
  return `${EX_SEARCH_URL}?${params.join("&")}`;
};

const normalizeTerm = (term: string): string =>
  term.trim().toLowerCase().replace(/^-/, "").replace(/_/g, " ");

const termsOf = (item: GalleryDto): Set<string> => {
  const terms = new Set<string>();
  const add = (namespace: string, name: string) =>
    terms.add(normalizeTerm(`${namespace}:${name}`));

  item.artists.forEach((name) => add("artist", name));
  item.groups.forEach((name) => add("group", name));
  item.series.forEach((name) => add("series", name));
  item.characters.forEach((name) => add("character", name));
  item.tags.forEach((tag) => add(tag.type, tag.name));
  if (item.type) add("type", item.type);
  if (item.languageName) add("language", item.languageName.english);
  return terms;
};

/**
 * 다운로더 차단 태그를 결과에서 거른다.
 *
 * 히토미 검색은 차단 태그를 음성 태그로 검색어에 붙이지만, EX는 f_search 길이 제한이
 * 있어 받은 뒤 거른다. 검색어에 직접 쓴 태그는 차단보다 우선한다(히토미 쪽과 같음).
 */
export const filterBlacklisted = (
  items: GalleryDto[],
  blacklist: string[],
  query: string,
): GalleryDto[] => {
  const searched = new Set(
    query
      .split(/\s+/)
      .filter((term) => term && !term.startsWith("-"))
      .map(normalizeTerm),
  );
  const blocked = blacklist
    .map(normalizeTerm)
    .filter((term) => term.includes(":") && !searched.has(term));
  if (blocked.length === 0) return items;

  return items.filter((item) => {
    const terms = termsOf(item);
    return !blocked.some((term) => terms.has(term));
  });
};

const mapWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
};

export interface EhSearchPageResult extends UnifiedSearchPage {
  /** 이 페이지에 실린 모든 gid. 차단 태그로 걸러진 것도 들어 있다 */
  gids: number[];
}

/** EX 검색 결과 한 페이지 */
export const fetchEhSearchPage = async (
  request: UnifiedSearchRequest,
  deps: UnifiedSearchDeps,
): Promise<EhSearchPageResult> => {
  const query = applyLanguage(request.language, request.query);
  const translated = toEhSearch(query);
  if (!translated.ok) throw new Error(translated.reason);

  const page = parseSearchPage(
    await deps.getHtml(
      buildEhSearchUrl({
        fSearch: translated.fSearch,
        fCats: translated.fCats,
        cursor: request.cursor,
        seek: request.seek,
      }),
    ),
  );

  for (const { gid, token } of page.entries) deps.rememberToken(gid, token);

  const onHitomi = await mapWithConcurrency(
    page.entries,
    HITOMI_LOOKUP_CONCURRENCY,
    (entry) => deps.lookupHitomi(entry.gid),
  );

  const missing = page.entries.filter((_, index) => !onHitomi[index]);
  const gdata = new Map<number, EhGdataEntry>();
  if (missing.length > 0) {
    for (const entry of await deps.fetchGdata(missing)) {
      gdata.set(entry.gid, entry);
    }
  }

  const items: GalleryDto[] = [];
  page.entries.forEach((entry, index) => {
    const hitomiDto = onHitomi[index];
    if (hitomiDto) {
      items.push({ ...hitomiDto, source: "hitomi", ehToken: entry.token });
      return;
    }
    const meta = gdata.get(entry.gid);
    if (meta) items.push(toEhGalleryDto(meta));
  });

  return {
    items: filterBlacklisted(items, deps.blacklist, query),
    nextCursor: page.nextCursor,
    totalText: page.totalText,
    gids: page.entries.map((entry) => entry.gid),
  };
};

/** EX만 켰을 때의 검색. EX 목록 그대로다 */
export const searchUnified = async (
  request: UnifiedSearchRequest,
  deps: UnifiedSearchDeps,
): Promise<UnifiedSearchPage> => {
  const { items, nextCursor, totalText } = await fetchEhSearchPage(
    request,
    deps,
  );
  return { items, nextCursor, totalText };
};

/**
 * 히토미 조회 결과를 잠시 기억한다. 무한 스크롤로 같은 페이지를 다시 그리거나
 * 같은 검색을 되풀이할 때 25건씩 다시 묻지 않게 한다
 */
export const createCachedLookup = <T>(
  lookup: (id: number) => Promise<T>,
  {
    ttlMs,
    max,
    now = Date.now,
  }: { ttlMs: number; max: number; now?: () => number },
): ((id: number) => Promise<T>) => {
  const cache = new Map<number, { value: T; at: number }>();
  return async (id) => {
    const hit = cache.get(id);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const value = await lookup(id);
    cache.delete(id);
    cache.set(id, { value, at: now() });
    if (cache.size > max) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return value;
  };
};
