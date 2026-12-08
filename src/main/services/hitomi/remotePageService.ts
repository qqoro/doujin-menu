import fs from "fs/promises";
import path from "path";
import PQueue from "p-queue";

/**
 * 받지 않은 갤러리의 페이지를 "갤러리 id + 페이지 번호"로 내주는 서비스.
 *
 * 렌더러에 원본 URL을 넘기지 않는 이유: 원본 URL은 gg.js에서 만들어져 시간이
 * 지나면 죽는다. URL을 들고 있는 쪽은 만료를 알 길이 없어 같은 주소만 계속
 * 두드리게 된다. 번호로 받으면 요청마다 여기서 주소를 새로 풀 수 있다.
 */

export interface PageSize {
  width: number;
  height: number;
}

/** node-hitomi의 Image에서 이 서비스가 쓰는 부분 */
export interface RemotePageFile extends PageSize {
  hash: string;
}

export interface RemotePageServiceOptions<F extends RemotePageFile> {
  /** 받은 페이지를 두는 폴더. electron의 app이 준비된 뒤에 읽도록 함수로 받는다 */
  cacheDir: () => string;
  retrieveGallery: (galleryId: number) => Promise<{ files: readonly F[] }>;
  /** 페이지의 원본 URL. 부를 때마다 지금 유효한 주소를 돌려줘야 한다 */
  resolveUrl: (file: F) => Promise<string>;
  fetchImpl?: typeof fetch;
  concurrency?: number;
  requestTimeout?: number;
  /** 원본 서버가 바쁘다고 답했을 때 같은 요청을 다시 보내는 횟수와 간격(ms) */
  busyRetries?: number;
  busyDelay?: number;
  onError?: (message: string, error: unknown) => void;
}

/** 기억해 두는 갤러리 수. 뷰어 창과 미리보기를 몇 개 띄워도 넉넉하다 */
const MAX_GALLERIES = 8;

// 6개를 한꺼번에 보내면 원본 서버가 가끔 503으로 밀어낸다
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_REQUEST_TIMEOUT = 30_000;
const DEFAULT_BUSY_RETRIES = 2;
const DEFAULT_BUSY_DELAY = 400;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36";

export class RemotePageNotFoundError extends Error {}

/**
 * 임시 폴더에 두는 원본 페이지 파일명.
 * `toTempImageFileName`이 원본 URL로 만드는 이름과 같아서 두 경로가 캐시를 나눠 쓴다.
 */
export const remotePageFileName = (galleryId: number, hash: string): string =>
  `${galleryId}_${hash}.webp`;

const exists = (filePath: string) =>
  fs.access(filePath).then(
    () => true,
    () => false,
  );

export function createRemotePageService<F extends RemotePageFile>({
  cacheDir,
  retrieveGallery,
  resolveUrl,
  fetchImpl = fetch,
  concurrency = DEFAULT_CONCURRENCY,
  requestTimeout = DEFAULT_REQUEST_TIMEOUT,
  busyRetries = DEFAULT_BUSY_RETRIES,
  busyDelay = DEFAULT_BUSY_DELAY,
  onError,
}: RemotePageServiceOptions<F>) {
  // Map은 삽입 순서를 유지하므로 이것만으로 LRU가 된다
  const galleries = new Map<number, Promise<{ files: readonly F[] }>>();
  const inflight = new Map<string, Promise<string>>();
  const queue = new PQueue({ concurrency });

  const getGallery = (galleryId: number) => {
    const cached = galleries.get(galleryId);
    if (cached) {
      galleries.delete(galleryId);
      galleries.set(galleryId, cached);
      return cached;
    }

    const pending = retrieveGallery(galleryId);
    galleries.set(galleryId, pending);
    // 실패는 기억하지 않는다. 다음 요청이 다시 조회할 수 있어야 한다
    pending.catch(() => {
      if (galleries.get(galleryId) === pending) galleries.delete(galleryId);
    });

    while (galleries.size > MAX_GALLERIES) {
      const oldest = galleries.keys().next();
      if (oldest.done) break;
      galleries.delete(oldest.value);
    }
    return pending;
  };

  const request = (url: string, galleryId: number) =>
    fetchImpl(url, {
      headers: {
        Referer: `https://hitomi.la/reader/${galleryId}.html`,
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(requestTimeout),
    });

  /** 원본 서버가 몰린 요청을 잠깐 밀어낼 때(429·5xx)는 조금 쉬었다 다시 받는다 */
  const requestWithBackoff = async (url: string, galleryId: number) => {
    let response = await request(url, galleryId);
    for (
      let attempt = 1;
      attempt <= busyRetries &&
      (response.status === 429 || response.status >= 500);
      attempt++
    ) {
      await new Promise((resolve) => setTimeout(resolve, busyDelay * attempt));
      response = await request(url, galleryId);
    }
    return response;
  };

  const download = async (galleryId: number, file: F, filePath: string) => {
    const url = await resolveUrl(file);
    let response = await requestWithBackoff(url, galleryId);

    // 주소가 그새 바뀌었으면 새 주소로 한 번 더 받는다. 같은 주소면 다시
    // 두드려도 결과가 같으므로 실패로 돌려보내고 재시도는 화면에 맡긴다
    if (!response.ok) {
      const fresh = await resolveUrl(file);
      if (fresh !== url) response = await requestWithBackoff(fresh, galleryId);
    }
    if (!response.ok) {
      throw new Error(`원본 서버 응답 ${response.status}`);
    }

    // 쓰다 만 파일이 캐시로 읽히지 않도록 다 쓴 뒤에 이름을 바꾼다
    const partial = `${filePath}.part`;
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(partial, Buffer.from(await response.arrayBuffer()));
    await fs.rename(partial, filePath);
  };

  /** 페이지 파일 경로. 캐시에 없으면 받아 온다 */
  const ensurePage = async (
    galleryId: number,
    pageIndex: number,
  ): Promise<string> => {
    const gallery = await getGallery(galleryId);
    const file = gallery.files[pageIndex];
    if (!file) {
      throw new RemotePageNotFoundError(
        `갤러리 ${galleryId}에 ${pageIndex}번 페이지가 없습니다.`,
      );
    }

    const filePath = path.join(
      cacheDir(),
      remotePageFileName(galleryId, file.hash),
    );
    if (await exists(filePath)) return filePath;

    // 같은 페이지를 미리 받기와 화면이 동시에 요청해도 한 번만 받는다
    const key = `${galleryId}/${pageIndex}`;
    const pending = inflight.get(key);
    if (pending) return pending;

    const task = queue
      .add(() => download(galleryId, file, filePath))
      .then(() => filePath)
      .finally(() => inflight.delete(key));
    inflight.set(key, task);
    return task;
  };

  const servePage = async (
    galleryId: number,
    pageIndex: number,
  ): Promise<Response> => {
    if (
      !Number.isInteger(galleryId) ||
      !Number.isInteger(pageIndex) ||
      galleryId <= 0 ||
      pageIndex < 0
    ) {
      return new Response("Invalid URL", { status: 400 });
    }

    try {
      const filePath = await ensurePage(galleryId, pageIndex);
      const buffer = await fs.readFile(filePath);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return new Response(buffer as any, {
        headers: {
          "Content-Type": "image/webp",
          "Cache-Control": "private, max-age=86400",
        },
      });
    } catch (error) {
      if (error instanceof RemotePageNotFoundError) {
        return new Response("Page not found", { status: 404 });
      }
      onError?.(
        `원격 페이지를 받지 못했습니다 (${galleryId}/${pageIndex})`,
        error,
      );
      return new Response("Upstream error", { status: 502 });
    }
  };

  const getPageSizes = async (galleryId: number): Promise<PageSize[]> => {
    const gallery = await getGallery(galleryId);
    return gallery.files.map(({ width, height }) => ({ width, height }));
  };

  return { servePage, getPageSizes };
}

export type RemotePageService = ReturnType<typeof createRemotePageService>;

/** `doujin-menu://hitomi/<galleryId>/<pageIndex>`의 호스트 자리 */
export const REMOTE_PAGE_HOST = "hitomi";

/** `/<galleryId>/<pageIndex>` 꼴의 경로를 읽는다. 맞지 않으면 null */
export const parseRemotePagePath = (
  pathname: string,
): { galleryId: number; pageIndex: number } | null => {
  const match = /^\/(\d+)\/(\d+)$/.exec(pathname);
  if (!match) return null;
  return { galleryId: Number(match[1]), pageIndex: Number(match[2]) };
};
