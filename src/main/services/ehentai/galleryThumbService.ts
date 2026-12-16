/**
 * 받지 않은 EX 갤러리의 페이지 썸네일을 "gid + 페이지 번호"로 내준다. 미리보기용이다.
 *
 * 갤러리 페이지(?p=N)에 실린 썸네일은 여러 장을 이어 붙인 스프라이트라, 칸 위치를
 * 읽어 잘라 낸다. 갤러리 페이지 한 번과 스프라이트 한 장으로 여러 장을 덮으므로
 * 장마다 리샘플 이미지를 받는 바로보기보다 요청이 훨씬 적다.
 *
 * - 한 갤러리 페이지에 몇 장이 실리는지는 계정 설정마다 달라, 첫 페이지의 칸 수로 정한다
 * - 실패는 기억하지 않는다. 다음 요청이 다시 받을 수 있어야 한다
 */
import {
  EhError,
  is509Url,
  classifyEhResponse,
  type EhProblem,
} from "./errors.js";
import {
  parseGalleryPage,
  parseGalleryThumbs,
  type EhGalleryThumb,
} from "./parse.js";

export interface ThumbRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface EhGalleryThumbServiceOptions {
  getToken: (gid: number) => string | null;
  /** 갤러리 페이지 HTML. p는 0부터 */
  fetchGalleryHtml: (gid: number, token: string, p: number) => Promise<string>;
  fetchImage: (url: string) => Promise<Response>;
  /** 스프라이트에서 한 칸을 잘라 이미지로 만든다 */
  crop: (sprite: Buffer, rect: ThumbRect) => Promise<Buffer>;
  isWaiting: () => boolean;
  /** 한도·차단을 만났을 때 */
  onStop: (problem: EhProblem) => void;
  onError?: (message: string, error: unknown) => void;
}

const MAX_GALLERIES = 8;
const MAX_SPRITES = 40;

const STOPPING = new Set<EhProblem["kind"]>(["limit", "banned"]);

class EhThumbNotFoundError extends Error {}

interface GalleryEntry {
  token: string;
  pages: Map<number, Promise<EhGalleryThumb[]>>;
  /** 첫 갤러리 페이지에서 읽은 장 수 */
  pageCount: number | null;
}

/** 오래 안 쓴 것부터 버리는 Map 접근 */
const touch = <K, V>(map: Map<K, V>, key: K, value: V, max: number) => {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next();
    if (oldest.done) break;
    map.delete(oldest.value);
  }
};

/** 실패한 Promise는 캐시에서 빼서 다음 요청이 다시 시도하게 한다 */
const remember = <K, V>(
  map: Map<K, Promise<V>>,
  key: K,
  load: () => Promise<V>,
  max: number,
): Promise<V> => {
  const cached = map.get(key);
  if (cached) {
    touch(map, key, cached, max);
    return cached;
  }
  const pending = load();
  touch(map, key, pending, max);
  pending.catch(() => {
    if (map.get(key) === pending) map.delete(key);
  });
  return pending;
};

const isHtml = (response: Response) =>
  (response.headers.get("content-type") ?? "").includes("text/html");

export function createEhGalleryThumbService({
  getToken,
  fetchGalleryHtml,
  fetchImage,
  crop,
  isWaiting,
  onStop,
  onError,
}: EhGalleryThumbServiceOptions) {
  const galleries = new Map<number, GalleryEntry>();
  const sprites = new Map<string, Promise<Buffer>>();

  const galleryOf = (gid: number, token: string): GalleryEntry => {
    const cached = galleries.get(gid);
    const entry =
      cached && cached.token === token
        ? cached
        : { token, pages: new Map(), pageCount: null };
    touch(galleries, gid, entry, MAX_GALLERIES);
    return entry;
  };

  const loadThumbs = (gid: number, entry: GalleryEntry, p: number) =>
    remember(
      entry.pages,
      p,
      async () => {
        const html = await fetchGalleryHtml(gid, entry.token, p);
        if (p === 0) entry.pageCount = parseGalleryPage(html).pageCount;
        return parseGalleryThumbs(html);
      },
      Number.POSITIVE_INFINITY,
    );

  const loadSprite = (url: string) =>
    remember(
      sprites,
      url,
      async () => {
        if (is509Url(url)) throw new EhError({ kind: "limit" });
        const response = await fetchImage(url);
        if (response.url && is509Url(response.url)) {
          throw new EhError({ kind: "limit" });
        }
        if (isHtml(response)) {
          const problem = classifyEhResponse(
            await response.text(),
            response.headers,
          );
          if (problem) throw new EhError(problem);
          throw new Error("썸네일 대신 웹 페이지가 왔습니다.");
        }
        if (!response.ok) {
          throw new Error(`썸네일 서버 응답 ${response.status}`);
        }
        return Buffer.from(await response.arrayBuffer());
      },
      MAX_SPRITES,
    );

  const findThumb = async (
    gid: number,
    token: string,
    pageIndex: number,
  ): Promise<EhGalleryThumb> => {
    const entry = galleryOf(gid, token);
    const first = await loadThumbs(gid, entry, 0);
    const perPage = first.length;
    if (perPage === 0 || entry.pageCount === null) {
      throw new Error("갤러리 페이지에서 썸네일을 찾지 못했습니다.");
    }
    if (pageIndex >= entry.pageCount) {
      throw new EhThumbNotFoundError(
        `갤러리 ${gid}에 ${pageIndex}번 페이지가 없습니다.`,
      );
    }
    const thumbs = await loadThumbs(
      gid,
      entry,
      Math.floor(pageIndex / perPage),
    );
    const thumb = thumbs.find((item) => item.page === pageIndex + 1);
    if (!thumb) {
      throw new Error(
        `갤러리 ${gid}의 ${pageIndex}번 썸네일을 찾지 못했습니다.`,
      );
    }
    return thumb;
  };

  const serveThumb = async (
    gid: number,
    pageIndex: number,
  ): Promise<Response> => {
    if (
      !Number.isInteger(gid) ||
      !Number.isInteger(pageIndex) ||
      gid <= 0 ||
      pageIndex < 0
    ) {
      return new Response("Invalid URL", { status: 400 });
    }

    const token = getToken(gid);
    if (!token) return new Response("Unknown gallery", { status: 404 });
    if (isWaiting()) return new Response("e-hentai waiting", { status: 503 });

    try {
      const thumb = await findThumb(gid, token, pageIndex);
      const image = await crop(await loadSprite(thumb.spriteUrl), thumb);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return new Response(image as any, {
        headers: {
          "Content-Type": "image/webp",
          "Cache-Control": "private, max-age=86400",
        },
      });
    } catch (error) {
      if (error instanceof EhThumbNotFoundError) {
        return new Response("Page not found", { status: 404 });
      }
      if (error instanceof EhError && STOPPING.has(error.problem.kind)) {
        if (!isWaiting()) onStop(error.problem);
        return new Response("e-hentai waiting", { status: 503 });
      }
      onError?.(
        `ExHentai 썸네일을 받지 못했습니다 (${gid}/${pageIndex})`,
        error,
      );
      return new Response("Upstream error", { status: 502 });
    }
  };

  return { serveThumb };
}

export type EhGalleryThumbService = ReturnType<
  typeof createEhGalleryThumbService
>;

/** `doujin-menu://ehentai-thumb/<gid>/<pageIndex>`의 호스트 자리 */
export const EH_THUMB_HOST = "ehentai-thumb";
