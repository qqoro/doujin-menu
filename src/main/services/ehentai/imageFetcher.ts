/**
 * 공용 다운로드 루프(imageDownloader)에 끼우는 EX용 fetch.
 *
 * 루프에는 `ehentai-page:<장>` 가짜 주소를 넘기고, 실제 주소는 여기서 장마다 늦게 푼다.
 * 주소를 미리 다 풀면 장마다 1초씩 기다린 뒤에야 첫 장을 받기 시작하고, 이어받기로
 * 건너뛸 장도 모두 풀게 된다.
 *
 * - 실패한 장은 다음 시도에서 /s/ 페이지를 `?nl=`로 다시 읽어 다른 서버를 받는다(최대 2번).
 *   첫 시도에 nl을 쓰면 H@H를 건너뛴 값으로 한도 50점이 깎인다
 * - 한도·차단·쿠키 만료는 장 하나의 실패가 아니라 갤러리 전체를 멈출 일이라 `problem`에
 *   남기고, 루프는 `shouldStop`으로 끊는다
 * - 원본은 모드를 따른다
 *   - free: 무료로 판정되고 GP 잔액을 읽을 수 있을 때만. 3번째 원본 뒤 GP가 줄었으면
 *     이 갤러리는 리샘플로 돌리고 원본을 쉰다
 *   - always: 원본만 받는다. GP가 모자라거나 원본을 거절당하면 갤러리를 멈춘다.
 *     리샘플로 넘어가면 한 작품에 화질이 섞인다
 *   원본 링크가 없는 장은 보이는 이미지가 이미 원본 크기라 모드와 무관하게 그대로 받는다
 */
import type { EhOriginalsMode } from "../../../types/ipc.js";
import type { EhClient } from "./client.js";
import {
  classifyEhResponse,
  EhError,
  is509Url,
  type EhProblem,
} from "./errors.js";
import { EH_REFERER } from "./hosts.js";
import { isOriginalFree, type OriginalRedirect } from "./originals.js";
import type { EhPageImage } from "./parse.js";
import type { EhPageResolver } from "./pages.js";

export const EH_PAGE_URL_PREFIX = "ehentai-page:";

/** 실패한 장을 nl로 다시 읽는 최대 횟수 */
export const MAX_NL_RETRIES = 2;

/** 몇 번째 원본을 받은 뒤 GP를 다시 확인하는가 */
export const GP_CHECK_AFTER_ORIGINALS = 3;

export const toEhPageUrls = (pageCount: number): string[] =>
  Array.from(
    { length: pageCount },
    (_, index) => `${EH_PAGE_URL_PREFIX}${index + 1}`,
  );

export interface EhImageFetcherDeps {
  client: EhClient;
  resolver: EhPageResolver;
  /** /fullimg/ 주소의 리디렉션 대상만 읽는다 */
  fetchOriginalRedirect(url: string): Promise<OriginalRedirect>;
  /** 정확한 GP. 못 읽으면 null */
  readGp(): Promise<number | null>;
  /** free 모드에서 GP 차감을 감지했을 때. 원본을 쉬고 알린다 */
  pauseOriginals(): void;
  now?: () => number;
}

export interface EhImageFetcher {
  fetch(url: string): Promise<Response>;
  /** 갤러리 전체를 멈춰야 하는 문제. 없으면 null */
  readonly problem: EhProblem | null;
  /** 원본 받기가 아직 켜져 있는지 (테스트·로그용) */
  readonly originalsActive: boolean;
}

const isHtml = (response: Response) =>
  (response.headers.get("content-type") ?? "").includes("text/html");

/** 본문을 먼저 다 읽어 둔다. 뒤이은 GP 확인 동안 스트림이 멈춰 있지 않게 한다 */
const buffered = async (response: Response): Promise<Response> =>
  new Response(await response.arrayBuffer(), {
    status: response.status,
    headers: response.headers,
  });

const STOPPING_PROBLEMS = new Set<EhProblem["kind"]>([
  "limit",
  "banned",
  "sadPanda",
]);

/** always 모드에서는 원본을 못 받는 것도 갤러리를 멈출 일이다 */
const ALWAYS_STOPPING_PROBLEMS = new Set<EhProblem["kind"]>([
  ...STOPPING_PROBLEMS,
  "needGp",
  "originalDenied",
]);

const failedPage = () => new Response(null, { status: 502 });

export const createEhImageFetcher = ({
  deps,
  postedMs,
  mode,
  gpBefore,
}: {
  deps: EhImageFetcherDeps;
  postedMs: number;
  mode: EhOriginalsMode;
  /** free 모드에서 시작 전에 읽은 GP. null이면 원본을 받지 않는다 */
  gpBefore: number | null;
}): EhImageFetcher => {
  const { client, resolver, now = Date.now } = deps;
  const failures = new Map<number, number>();
  const always = mode === "always";
  const stopping = always ? ALWAYS_STOPPING_PROBLEMS : STOPPING_PROBLEMS;
  let problem: EhProblem | null = null;
  let originalsActive = always || (mode === "free" && gpBefore !== null);
  let originalCount = 0;

  const imageHeaders = { Referer: EH_REFERER };

  const stopWith = (found: EhProblem): never => {
    problem = found;
    throw new EhError(found);
  };

  /** HTML이 왔다면 무슨 문제인지 본다. 멈출 문제면 던진다 */
  const inspectHtml = async (response: Response): Promise<EhProblem | null> => {
    const found = classifyEhResponse(await response.text(), response.headers);
    if (found && stopping.has(found.kind)) stopWith(found);
    return found;
  };

  /** free 모드에서 3번째 원본 뒤 GP가 줄었으면 이 갤러리는 리샘플로 받고 원본을 쉰다 */
  const checkGp = async () => {
    if (always || gpBefore === null) return;
    originalCount++;
    if (originalCount !== GP_CHECK_AFTER_ORIGINALS) return;
    const gpAfter = await deps.readGp();
    if (gpAfter === null || gpAfter < gpBefore) {
      originalsActive = false;
      if (gpAfter !== null) deps.pauseOriginals();
    }
  };

  const pickImage = (page: number, failed: number): Promise<EhPageImage> => {
    if (failed === 0) return resolver.resolve(page);
    if (failed <= MAX_NL_RETRIES) return resolver.reload(page);
    resolver.invalidate(page);
    return resolver.resolve(page);
  };

  /**
   * 원본을 받는다. null이면 리샘플로 받는다.
   * always 모드는 null을 돌려주지 않는다. 실패한 응답을 돌려주면 루프가 그 장을 다시 받는다
   */
  const tryOriginal = async (image: EhPageImage): Promise<Response | null> => {
    if (!originalsActive || !image.originalUrl) return null;
    // 받는 도중 피크 시간에 들어서면 남은 장은 리샘플로 받는다
    if (!always && !isOriginalFree(postedMs, now())) {
      originalsActive = false;
      return null;
    }

    const redirect = await deps.fetchOriginalRedirect(image.originalUrl);
    if (redirect.kind === "denied") {
      const found = classifyEhResponse(redirect.body, {
        get: () => "no-cache",
      });
      if (found && stopping.has(found.kind)) stopWith(found);
      if (always) stopWith({ kind: "originalDenied" });
      originalsActive = false;
      return null;
    }

    const response = await client.request(redirect.url, {
      paced: false,
      headers: imageHeaders,
    });
    if (isHtml(response)) {
      if ((await inspectHtml(response))?.kind === "needGp") {
        originalsActive = false;
      }
      return always ? failedPage() : null;
    }
    if (!response.ok) return always ? response : null;

    const result = await buffered(response);
    await checkGp();
    return result;
  };

  const fetchPage = async (page: number): Promise<Response> => {
    const failed = failures.get(page) ?? 0;
    const image = await pickImage(page, failed);

    const original = await tryOriginal(image);
    if (original) return original;

    if (is509Url(image.imageUrl)) stopWith({ kind: "limit" });
    const response = await client.request(image.imageUrl, {
      paced: false,
      headers: imageHeaders,
    });
    if (response.url && is509Url(response.url)) stopWith({ kind: "limit" });
    if (isHtml(response)) {
      await inspectHtml(response);
      return failedPage();
    }
    return response;
  };

  return {
    async fetch(url) {
      const page = Number(url.slice(EH_PAGE_URL_PREFIX.length));
      try {
        const response = await fetchPage(page);
        if (!response.ok) failures.set(page, (failures.get(page) ?? 0) + 1);
        return response;
      } catch (error) {
        if (error instanceof EhError && stopping.has(error.problem.kind)) {
          problem ??= error.problem;
        }
        failures.set(page, (failures.get(page) ?? 0) + 1);
        throw error;
      }
    },
    get problem() {
      return problem;
    },
    get originalsActive() {
      return originalsActive;
    },
  };
};
