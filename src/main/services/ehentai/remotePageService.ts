/**
 * 받지 않은 EX 갤러리의 페이지를 "gid + 페이지 번호"로 내준다. 히토미 쪽
 * remotePageService와 같은 원칙이다: 렌더러는 원본 주소를 보지 않고, 요청마다
 * 여기서 장 주소를 풀어 임시 폴더로 받는다.
 *
 * - 장 주소 풀기(/s/·showpage)는 클라이언트의 1초 페이스를 그대로 탄다
 * - 한도·차단을 만나면 onStop으로 알리고(EX 쉬는 중), 쉬는 동안은 네트워크를 타지 않고 바로 실패한다
 */
import fs from "fs/promises";
import path from "path";
import PQueue from "p-queue";
import {
  classifyEhResponse,
  EhError,
  is509Url,
  type EhProblem,
} from "./errors.js";
import type { EhPageImage } from "./parse.js";
import type { EhPageResolver } from "./pages.js";

export interface EhRemotePageServiceOptions {
  /** 받은 페이지를 두는 폴더. electron의 app이 준비된 뒤에 읽도록 함수로 받는다 */
  cacheDir: () => string;
  getToken: (gid: number) => string | null;
  /** 갤러리 페이지를 읽어 장 주소 해석기를 만든다 */
  openGallery: (gid: number, token: string) => Promise<EhPageResolver>;
  /** 이미지 서버 요청 */
  fetchImage: (url: string) => Promise<Response>;
  isWaiting: () => boolean;
  /** 한도·차단을 만났을 때 */
  onStop: (problem: EhProblem) => void;
  concurrency?: number;
  /** 해석기를 기억하는 시간. 지나면 갤러리 페이지를 다시 읽는다 */
  resolverTtlMs?: number;
  now?: () => number;
  onError?: (message: string, error: unknown) => void;
}

const MAX_GALLERIES = 8;
const DEFAULT_CONCURRENCY = 2;
const DEFAULT_RESOLVER_TTL = 30 * 60 * 1000;

/** 실패한 장을 nl로 다시 읽는 최대 횟수. 넘으면 주소를 처음부터 다시 푼다 */
const MAX_NL_RETRIES = 2;

const STOPPING = new Set<EhProblem["kind"]>(["limit", "banned"]);

export class EhRemotePageNotFoundError extends Error {}

/** 임시 폴더의 파일명. 확장자는 받은 뒤에야 알 수 있어 내용으로 형식을 읽는다 */
export const ehRemotePageFileName = (gid: number, pageIndex: number): string =>
  `ehentai_${gid}_${pageIndex}.img`;

export const sniffImageType = (bytes: Uint8Array): string => {
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...bytes.subarray(start, end));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  return "application/octet-stream";
};

const exists = (filePath: string) =>
  fs.access(filePath).then(
    () => true,
    () => false,
  );

const isHtml = (response: Response) =>
  (response.headers.get("content-type") ?? "").includes("text/html");

export function createEhRemotePageService({
  cacheDir,
  getToken,
  openGallery,
  fetchImage,
  isWaiting,
  onStop,
  concurrency = DEFAULT_CONCURRENCY,
  resolverTtlMs = DEFAULT_RESOLVER_TTL,
  now = Date.now,
  onError,
}: EhRemotePageServiceOptions) {
  const resolvers = new Map<
    number,
    { token: string; at: number; pending: Promise<EhPageResolver> }
  >();
  const inflight = new Map<string, Promise<string>>();
  const failures = new Map<string, number>();
  const queue = new PQueue({ concurrency });

  const getResolver = (gid: number, token: string) => {
    const cached = resolvers.get(gid);
    if (cached && cached.token === token && now() - cached.at < resolverTtlMs) {
      resolvers.delete(gid);
      resolvers.set(gid, cached);
      return cached.pending;
    }

    const pending = openGallery(gid, token);
    const entry = { token, at: now(), pending };
    resolvers.delete(gid);
    resolvers.set(gid, entry);
    // 실패는 기억하지 않는다. 다음 요청이 다시 열 수 있어야 한다
    pending.catch(() => {
      if (resolvers.get(gid) === entry) resolvers.delete(gid);
    });

    while (resolvers.size > MAX_GALLERIES) {
      const oldest = resolvers.keys().next();
      if (oldest.done) break;
      resolvers.delete(oldest.value);
    }
    return pending;
  };

  /** 첫 시도는 그냥 풀고, 실패했던 장은 nl로 다른 서버를 받는다(H@H 한도 차감을 피하려 첫 시도엔 nl을 쓰지 않는다) */
  const pickImage = (
    resolver: EhPageResolver,
    page: number,
    failed: number,
  ): Promise<EhPageImage> => {
    if (failed === 0) return resolver.resolve(page);
    if (failed <= MAX_NL_RETRIES) return resolver.reload(page);
    resolver.invalidate(page);
    return resolver.resolve(page);
  };

  const download = async (
    resolver: EhPageResolver,
    key: string,
    page: number,
    filePath: string,
  ) => {
    const image = await pickImage(resolver, page, failures.get(key) ?? 0);
    if (is509Url(image.imageUrl)) throw new EhError({ kind: "limit" });

    const response = await fetchImage(image.imageUrl);
    if (response.url && is509Url(response.url)) {
      throw new EhError({ kind: "limit" });
    }
    if (isHtml(response)) {
      const problem = classifyEhResponse(
        await response.text(),
        response.headers,
      );
      if (problem) throw new EhError(problem);
      throw new Error("이미지 대신 웹 페이지가 왔습니다.");
    }
    if (!response.ok) throw new Error(`이미지 서버 응답 ${response.status}`);

    // 쓰다 만 파일이 캐시로 읽히지 않도록 다 쓴 뒤에 이름을 바꾼다
    const partial = `${filePath}.part`;
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(partial, Buffer.from(await response.arrayBuffer()));
    await fs.rename(partial, filePath);
  };

  const ensurePage = async (
    gid: number,
    token: string,
    pageIndex: number,
  ): Promise<string> => {
    const filePath = path.join(
      cacheDir(),
      ehRemotePageFileName(gid, pageIndex),
    );
    if (await exists(filePath)) return filePath;

    const key = `${gid}/${pageIndex}`;
    const pending = inflight.get(key);
    if (pending) return pending;

    const task = queue
      .add(async () => {
        // 줄을 서 있는 사이 쉬는 중에 들어갔으면 요청을 보내지 않는다
        if (isWaiting()) throw new EhError({ kind: "limit" });
        const resolver = await getResolver(gid, token);
        if (pageIndex >= resolver.pageCount) {
          throw new EhRemotePageNotFoundError(
            `갤러리 ${gid}에 ${pageIndex}번 페이지가 없습니다.`,
          );
        }
        try {
          await download(resolver, key, pageIndex + 1, filePath);
          failures.delete(key);
        } catch (error) {
          failures.set(key, (failures.get(key) ?? 0) + 1);
          throw error;
        }
      })
      .then(() => filePath)
      .finally(() => inflight.delete(key));
    inflight.set(key, task);
    return task;
  };

  const servePage = async (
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

    try {
      // 이미 받아 둔 장은 쉬는 중에도 보여 준다
      const cached = path.join(
        cacheDir(),
        ehRemotePageFileName(gid, pageIndex),
      );
      if (!(await exists(cached)) && isWaiting()) {
        return new Response("e-hentai waiting", { status: 503 });
      }

      const buffer = await fs.readFile(await ensurePage(gid, token, pageIndex));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return new Response(buffer as any, {
        headers: {
          "Content-Type": sniffImageType(buffer),
          "Cache-Control": "private, max-age=86400",
        },
      });
    } catch (error) {
      if (error instanceof EhRemotePageNotFoundError) {
        return new Response("Page not found", { status: 404 });
      }
      if (error instanceof EhError && STOPPING.has(error.problem.kind)) {
        // 큐에서 기다리다 쉬는 중을 만난 요청은 이미 알린 상태다
        if (!isWaiting()) onStop(error.problem);
        return new Response("e-hentai waiting", { status: 503 });
      }
      onError?.(
        `ExHentai 페이지를 받지 못했습니다 (${gid}/${pageIndex})`,
        error,
      );
      return new Response("Upstream error", { status: 502 });
    }
  };

  return { servePage };
}

export type EhRemotePageService = ReturnType<typeof createEhRemotePageService>;

/** `doujin-menu://ehentai/<gid>/<pageIndex>`의 호스트 자리 */
export const EH_REMOTE_PAGE_HOST = "ehentai";
