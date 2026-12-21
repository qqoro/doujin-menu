/**
 * EX 요청을 실제로 내보내는 층.
 *
 * Node의 전역 fetch는 e-hentai.org에서 연결이 끊긴다(SNI 필터). impit은 크롬과 같은
 * 모양으로 연결하고 HTTP/3를 쓸 수 있어서 그 호스트에 닿는다.
 */
import { Impit, type ImpitOptions } from "impit";
import { EH_USER_AGENT, type FetchLike } from "./client.js";
import type { EhCookieJar } from "./cookieJar.js";
import {
  classifyOriginalRedirect,
  type OriginalRedirect,
} from "./originals.js";

/** impit 인스턴스에서 쓰는 부분만 */
export interface ImpitLike {
  fetch(
    url: string,
    init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      redirect?: "follow" | "manual" | "error";
      forceHttp3?: boolean;
    },
  ): Promise<{
    status: number;
    headers: Headers;
    arrayBuffer(): Promise<ArrayBuffer>;
  }>;
}

export interface EhTransport {
  fetch: FetchLike;
  /** 원본 링크의 리디렉션 주소만 읽는다. 따라가지 않는다 */
  requestOriginalRedirect(url: string): Promise<OriginalRedirect>;
}

const HTTP3_HOST = "e-hentai.org";
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_REDIRECTS = 10;

/**
 * e-hentai.org는 TCP가 끊기므로 처음부터 HTTP/3로 보낸다.
 * 하위 도메인은 넣지 않는다. api.e-hentai.org처럼 QUIC을 받지 않는 호스트가 있다.
 */
export const needsHttp3 = (url: string): boolean => {
  try {
    return new URL(url).hostname.toLowerCase() === HTTP3_HOST;
  } catch {
    return false;
  }
};

const isRedirectStatus = (status: number) => status >= 300 && status < 400;

/** 이 상태에 본문을 주면 Response 생성자가 던진다 */
const cannotHaveBody = (status: number) =>
  status === 204 || status === 205 || status === 304;

const toPlainHeaders = (init: RequestInit["headers"]) => {
  const plain: Record<string, string> = {};
  new Headers(init).forEach((value, name) => {
    plain[name] = value;
  });
  return plain;
};

/** Location이 없거나 주소로 읽을 수 없으면 null */
const resolveLocation = (headers: Headers, base: string): string | null => {
  const location = headers.get("location");
  if (!location) return null;
  try {
    return new URL(location, base).href;
  } catch {
    return null;
  }
};

interface Hop {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

export const createEhTransport = (clients: {
  http3: ImpitLike;
  plain: ImpitLike;
}): EhTransport => {
  // 리디렉션은 impit에 맡기지 않는다. impit은 처음 고른 인스턴스와 forceHttp3를
  // 끝까지 쓰는데, 홉마다 호스트가 달라지면 HTTP/3 여부도 달라져야 한다.
  const send = ({ url, method, headers, body }: Hop) => {
    const http3 = needsHttp3(url);
    return (http3 ? clients.http3 : clients.plain).fetch(url, {
      method,
      headers,
      body,
      redirect: "manual",
      forceHttp3: http3 ? true : undefined,
    });
  };

  const firstHop = (url: string, init: RequestInit = {}): Hop => {
    if (init.body != null && typeof init.body !== "string") {
      throw new TypeError("EX 전송은 문자열 본문만 보냅니다.");
    }
    return {
      url,
      method: (init.method ?? "GET").toUpperCase(),
      headers: toPlainHeaders(init.headers),
      body: init.body ?? undefined,
    };
  };

  /** 303, 그리고 POST가 받은 301·302는 본문 없는 GET으로 바뀐다 */
  const nextHop = (hop: Hop, status: number, url: string): Hop => {
    const becomesGet =
      status === 303 ||
      ((status === 301 || status === 302) && hop.method === "POST");
    if (!becomesGet) return { ...hop, url };

    const headers = { ...hop.headers };
    delete headers["content-type"];
    delete headers["content-length"];
    return { url, method: "GET", headers, body: undefined };
  };

  return {
    fetch: async (url, init) => {
      const mode = init?.redirect ?? "follow";
      let hop = firstHop(url, init);

      for (let redirects = 0; ; redirects++) {
        const reply = await send(hop);
        const { status, headers } = reply;
        const target = isRedirectStatus(status)
          ? resolveLocation(headers, hop.url)
          : null;

        if (target && mode === "error") {
          throw new TypeError(`예상하지 못한 리디렉션: ${hop.url}`);
        }
        if (target && mode === "follow") {
          if (redirects >= MAX_REDIRECTS) {
            throw new Error(`리디렉션이 너무 많습니다: ${url}`);
          }
          hop = nextHop(hop, status, target);
          continue;
        }

        const body =
          isRedirectStatus(status) || cannotHaveBody(status)
            ? null
            : await reply.arrayBuffer();
        const response = new Response(body, { status, headers });
        // 만든 Response의 url은 비어 있다. 받는 쪽이 최종 주소로 509.gif를 알아본다
        Object.defineProperty(response, "url", { value: hop.url });
        return response;
      }
    },

    requestOriginalRedirect: async (url) => {
      const reply = await send(
        firstHop(url, { headers: { "User-Agent": EH_USER_AGENT } }),
      );
      if (isRedirectStatus(reply.status)) {
        const target = resolveLocation(reply.headers, url);
        return target
          ? classifyOriginalRedirect(target)
          : { kind: "denied", body: "" };
      }
      return {
        kind: "denied",
        body: new TextDecoder().decode(await reply.arrayBuffer()),
      };
    },
  };
};

/** 실제 impit 인스턴스 둘을 만든다. 둘이 쿠키 저장소 하나를 같이 쓴다 */
export const createImpitClients = (
  jar: EhCookieJar,
): { http3: ImpitLike; plain: ImpitLike } => {
  const cookieJar = {
    setCookie: (cookie: string, url: string) => jar.setCookie(cookie, url),
    getCookieString: (url: string) => jar.getCookieString(url),
  };
  const base: ImpitOptions = {
    browser: "chrome",
    timeout: REQUEST_TIMEOUT_MS,
    cookieJar,
  };
  return {
    http3: new Impit({ ...base, http3: true }) as unknown as ImpitLike,
    plain: new Impit(base) as unknown as ImpitLike,
  };
};
