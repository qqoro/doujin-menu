/**
 * e-hentai 요청 클라이언트.
 *
 * 실제 fetch는 주입받는다. 운영에서는 transport.ts의 impit 전송이고 테스트에서는 가짜다.
 */
import { classifyEhResponse, EhError } from "./errors.js";

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface EhClientDeps {
  fetch: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** 페이스 요청끼리의 최소 시작 간격 */
  minIntervalMs?: number;
}

export type EhRequestInit = RequestInit & { paced?: boolean };

export interface EhClient {
  request(url: string, init?: EhRequestInit): Promise<Response>;
  getHtml(url: string, init?: EhRequestInit): Promise<string>;
  /** fetch를 거치지 않는 요청(원본 리디렉션 읽기)이 페이스 순서를 받을 때 쓴다 */
  pace(): Promise<void>;
}

export const EH_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";

const DEFAULT_MIN_INTERVAL_MS = 1000;

/** impit이 연결을 맺거나 읽다가 끊겼을 때 붙이는 오류 이름. 시간 초과는 다른 이름이다 */
const DROPPED_CONNECTION_ERRORS = new Set(["ConnectError", "ReadError"]);

/** 첫 연결이 끊기는 일이 있어 한 번만 다시 시도한다 */
const isConnectionReset = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { cause?: { code?: string } })?.cause?.code;
  const name = error instanceof Error ? error.name : "";
  return (
    DROPPED_CONNECTION_ERRORS.has(name) ||
    message.includes("ERR_CONNECTION_RESET") ||
    message.includes("ECONNRESET") ||
    code === "ECONNRESET"
  );
};

export const createEhClient = ({
  fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
}: EhClientDeps): EhClient => {
  // 동시에 들어온 페이스 요청은 이 체인에 줄을 선다
  let queue: Promise<void> = Promise.resolve();
  let lastStart = Number.NEGATIVE_INFINITY;

  const waitTurn = (): Promise<void> => {
    const turn = queue.then(async () => {
      const wait = lastStart + minIntervalMs - now();
      if (wait > 0) await sleep(wait);
      lastStart = now();
    });
    queue = turn.catch(() => undefined);
    return turn;
  };

  const request = async (
    url: string,
    { paced = true, ...init }: EhRequestInit = {},
  ): Promise<Response> => {
    if (paced) await waitTurn();

    const headers = new Headers(init.headers);
    if (!headers.has("User-Agent")) headers.set("User-Agent", EH_USER_AGENT);
    const finalInit: RequestInit = { ...init, headers };

    try {
      return await fetch(url, finalInit);
    } catch (error) {
      if (!isConnectionReset(error)) throw error;
      return fetch(url, finalInit);
    }
  };

  const getHtml = async (url: string, init?: EhRequestInit) => {
    const response = await request(url, init);
    const body = await response.text();
    const problem = classifyEhResponse(body, response.headers);
    if (problem) throw new EhError(problem);
    return body;
  };

  return { request, getHtml, pace: waitTurn };
};
