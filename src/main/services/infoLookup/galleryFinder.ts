import type { Gallery } from "node-hitomi";
import PQueue from "p-queue";
import { computeCoverHash } from "../duplicateDetection/computeCoverHash.js";
import { hitomi } from "../hitomi/client.js";
import { resolveThumbnailUrl } from "../hitomi/gallery.js";
import { parseTags, withTimeout } from "../hitomi/tags.js";
import { parseBookName } from "./bookName.js";
import { isSameCover, pickCandidate, titlesMatch } from "./candidateMatch.js";

export interface LookupBook {
  /** 확장자를 뺀 파일명 또는 폴더명 */
  name: string;
  pageCount: number;
  coverHash: string | null;
}

export interface LookupCandidate {
  gallery: Gallery;
  thumbnailUrl: string;
  sameCover: boolean;
}

export interface LookupResult {
  /** 확정한 갤러리. 확정하지 못하면 null */
  matched: Gallery | null;
  /** 확정하지 못했을 때 사람이 고를 후보. 제목이 맞은 갤러리들이다 */
  candidates: LookupCandidate[];
}

export interface GalleryFinder {
  find(book: LookupBook): Promise<LookupResult>;
}

const NOTHING: LookupResult = { matched: null, candidates: [] };

const REQUEST_TIMEOUT = 30_000;
const CONCURRENCY = 4;

/**
 * 한 작가에서 살펴볼 갤러리 수의 상한.
 *
 * 갤러리 정보는 묶어서 받을 방법이 없어 하나에 요청 하나다. 실측한 작가 83명은
 * 언어를 정했을 때 최대 151개였고, 이보다 많다면 작가가 아니라 흔한 낱말이
 * 태그로 잡힌 경우다.
 */
const MAX_CREATOR_GALLERIES = 300;

const isNotFound = (error: unknown): boolean =>
  /\b404\b/.test((error as Error)?.message ?? "");

/**
 * 파일명의 작가와 제목, 표지로 히토미 갤러리를 찾는다.
 *
 * 작가(없으면 그룹)의 해당 언어 갤러리를 전부 받아 제목으로 추리고, 남은 후보의
 * 썸네일을 받아 표지로 확정한다. 제목 색인은 쓰지 않는다. 낱말 하나를 찾는 데
 * 요청이 8건쯤 나가서, 목록을 통째로 받는 쪽이 더 적게 든다.
 *
 * 받은 목록과 갤러리, 썸네일 해시는 기억해 둔다. 같은 작가의 책이 이어서 오는
 * 일괄 작업에서 요청이 겹치지 않게 하려는 것이라 작업 하나에 하나씩 만든다.
 */
export const createGalleryFinder = (language: string): GalleryFinder => {
  const queue = new PQueue({ concurrency: CONCURRENCY });
  const idsByCreator = new Map<string, Promise<number[]>>();
  const galleries = new Map<number, Promise<Gallery | null>>();
  const hashes = new Map<number, Promise<string | null>>();

  const fetchCreatorIds = async (creator: string): Promise<number[]> => {
    for (const type of ["artist", "group"]) {
      let tags;
      try {
        tags = parseTags(`${type}:${creator} language:${language}`);
      } catch {
        return [];
      }
      try {
        const references = await withTimeout(
          hitomi.galleries.list({ tags }),
          REQUEST_TIMEOUT,
          `갤러리 목록 조회 시간 초과: ${type}:${creator}`,
        );
        if (references.length > 0) {
          return references
            .slice(0, MAX_CREATOR_GALLERIES)
            .map((reference) => reference.id);
        }
      } catch (error) {
        // 없는 태그는 목록 파일이 404로 돌아온다
        if (!isNotFound(error)) throw error;
      }
    }
    return [];
  };

  const cached = <K, V>(
    cache: Map<K, Promise<V>>,
    key: K,
    load: () => Promise<V>,
  ): Promise<V> => {
    let pending = cache.get(key);
    if (!pending) {
      pending = load();
      cache.set(key, pending);
      // 실패를 기억하면 잠깐의 네트워크 오류가 그 작가의 책 전부로 번진다
      pending.catch(() => cache.delete(key));
    }
    return pending;
  };

  const getGallery = (id: number) =>
    cached(galleries, id, () =>
      queue.add(async () => {
        try {
          return await withTimeout(
            hitomi.galleries.retrieve(id),
            REQUEST_TIMEOUT,
            `갤러리 조회 시간 초과: ${id}`,
          );
        } catch (error) {
          // 목록에는 있는데 지워진 갤러리
          if (isNotFound(error)) return null;
          // 태그가 없는 갤러리는 응답의 tags가 null이라 node-hitomi가 읽다가 죽는다.
          // 그 갤러리만 빼지 않으면 같은 작가의 책이 전부 실패한다
          if (error instanceof TypeError) return null;
          throw error;
        }
      }),
    );

  const getCoverHash = (gallery: Gallery) =>
    cached(hashes, gallery.id, () =>
      queue.add(async () => {
        const response = await fetch(await resolveThumbnailUrl(gallery), {
          headers: { Referer: "https://hitomi.la/" },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT),
        });
        if (!response.ok) return null;
        try {
          return await computeCoverHash(
            Buffer.from(await response.arrayBuffer()),
          );
        } catch {
          return null;
        }
      }),
    );

  const withCoverHash = (list: Gallery[]) =>
    Promise.all(
      list.map(async (gallery) => ({
        gallery,
        id: gallery.id,
        pageCount: gallery.files.length,
        coverHash: await getCoverHash(gallery),
      })),
    );

  const toResult = async (
    book: LookupBook,
    hashed: { gallery: Gallery; coverHash: string | null }[],
  ): Promise<LookupResult> => ({
    matched: null,
    candidates: await Promise.all(
      hashed.map(async ({ gallery, coverHash }) => ({
        gallery,
        thumbnailUrl: await resolveThumbnailUrl(gallery),
        sameCover: isSameCover(book.coverHash, coverHash),
      })),
    ),
  });

  const find = async (book: LookupBook): Promise<LookupResult> => {
    const { creators, titles } = parseBookName(book.name);
    if (!book.coverHash || titles.length === 0) return NOTHING;

    for (const creator of creators) {
      const ids = await cached(idsByCreator, creator, () =>
        fetchCreatorIds(creator),
      );
      if (ids.length === 0) continue;

      const listed = (await Promise.all(ids.map(getGallery))).filter(
        (gallery): gallery is Gallery => gallery !== null,
      );
      const titled = listed.filter((gallery) =>
        titlesMatch(titles, gallery.title.display),
      );
      const hashed = await withCoverHash(titled);

      const pickedId = pickCandidate(book, hashed);
      const matched = titled.find((gallery) => gallery.id === pickedId);
      if (matched) return { matched, candidates: [] };
      if (hashed.length > 0) return toResult(book, hashed);

      // 제목이 하나도 안 맞으면 표지가 같은 갤러리를 후보로 올린다.
      // 제목 확인이 빠졌으므로 확정하지 않고 사람이 고르게 한다
      const sameCover = (await withCoverHash(listed)).filter(({ coverHash }) =>
        isSameCover(book.coverHash, coverHash),
      );
      if (sameCover.length > 0) return toResult(book, sameCover);
    }
    return NOTHING;
  };

  return { find };
};
