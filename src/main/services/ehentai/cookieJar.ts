/**
 * EX 요청에 쓰는 쿠키 저장소.
 *
 * EX가 쓰는 속성은 Domain과 만료뿐이라 그 둘만 다룬다. Path와 Secure는 보지 않는다
 * (EX의 쿠키는 전부 "/"이고 요청은 전부 HTTPS다).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { dirname } from "path";

export interface StoredCookie {
  name: string;
  value: string;
  /** 앞의 점을 뗀 소문자 도메인 */
  domain: string;
  /** Domain 속성 없이 받은 쿠키. 그 호스트에만 보낸다 */
  hostOnly: boolean;
  /** 만료 시각(ms). 세션 쿠키는 null이고 저장하지 않는다 */
  expires: number | null;
}

export interface CookieStorage {
  load(): StoredCookie[];
  save(cookies: StoredCookie[]): void;
}

export interface EhCookieJar {
  /** 응답의 Set-Cookie 한 줄 */
  setCookie(cookie: string, url: string): void;
  /** 요청에 붙일 "a=1; b=2" */
  getCookieString(url: string): string;
  get(host: string, name: string): string | null;
  /** 1년 유효한 도메인 쿠키를 넣는다 */
  set(domain: string, name: string, value: string): void;
  remove(domain: string, name: string): void;
}

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const normalizeDomain = (domain: string) =>
  domain.trim().replace(/^\./, "").toLowerCase();

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
};

const belongsTo = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

const matches = (cookie: StoredCookie, host: string) =>
  cookie.hostOnly ? host === cookie.domain : belongsTo(host, cookie.domain);

const keyOf = (cookie: Pick<StoredCookie, "name" | "domain">) =>
  `${cookie.domain}\n${cookie.name}`;

export const createEhCookieJar = (
  storage: CookieStorage,
  now: () => number = Date.now,
  onSaveError: (error: unknown) => void = () => {},
): EhCookieJar => {
  const cookies = new Map<string, StoredCookie>();
  for (const cookie of storage.load()) cookies.set(keyOf(cookie), cookie);

  // 파일에 못 써도 이번 실행 동안은 메모리의 쿠키로 요청이 나가야 한다
  const persist = () => {
    try {
      storage.save([...cookies.values()].filter((c) => c.expires !== null));
    } catch (error) {
      onSaveError(error);
    }
  };

  const alive = (cookie: StoredCookie) =>
    cookie.expires === null || cookie.expires > now();

  const put = (cookie: StoredCookie) => {
    const key = keyOf(cookie);
    const previous = cookies.get(key);

    if (!alive(cookie)) {
      if (!previous) return;
      cookies.delete(key);
      if (previous.expires !== null) persist();
      return;
    }

    const unchanged =
      previous?.value === cookie.value &&
      previous.hostOnly === cookie.hostOnly &&
      (previous.expires === null) === (cookie.expires === null);
    cookies.set(key, cookie);
    if (unchanged) return;
    if (cookie.expires !== null || (previous && previous.expires !== null)) {
      persist();
    }
  };

  const setCookie = (line: string, url: string) => {
    const host = hostOf(url);
    if (!host) return;

    const [pair, ...attributes] = line.split(";");
    const equalIndex = pair.indexOf("=");
    if (equalIndex <= 0) return;
    const name = pair.slice(0, equalIndex).trim();
    const value = pair.slice(equalIndex + 1).trim();
    if (!name) return;

    let domain = host;
    let hostOnly = true;
    let maxAge: number | null = null;
    let expiresAt: number | null = null;

    for (const attribute of attributes) {
      const index = attribute.indexOf("=");
      if (index === -1) continue;
      const key = attribute.slice(0, index).trim().toLowerCase();
      const raw = attribute.slice(index + 1).trim();

      if (key === "domain" && raw) {
        domain = normalizeDomain(raw);
        hostOnly = false;
      } else if (key === "max-age" && /^-?\d+$/.test(raw)) {
        maxAge = Number(raw);
      } else if (key === "expires") {
        const parsed = Date.parse(raw);
        if (!Number.isNaN(parsed)) expiresAt = parsed;
      }
    }

    // 다른 사이트가 EX 도메인의 쿠키를 심지 못하게 한다.
    // 점이 없는 Domain(org)은 그 아래 모든 사이트로 나가므로 받지 않는다
    if (!hostOnly && (!domain.includes(".") || !belongsTo(host, domain))) {
      return;
    }

    const expires = maxAge !== null ? now() + maxAge * 1000 : expiresAt;
    put({ name, value, domain, hostOnly, expires });
  };

  const getCookieString = (url: string) => {
    const host = hostOf(url);
    if (!host) return "";
    return [...cookies.values()]
      .filter((cookie) => alive(cookie) && matches(cookie, host))
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ");
  };

  return {
    setCookie,
    getCookieString,
    get: (host, name) => {
      const target = host.toLowerCase();
      for (const cookie of cookies.values()) {
        if (cookie.name === name && alive(cookie) && matches(cookie, target)) {
          return cookie.value;
        }
      }
      return null;
    },
    set: (domain, name, value) =>
      put({
        name,
        value,
        domain: normalizeDomain(domain),
        hostOnly: false,
        expires: now() + ONE_YEAR_MS,
      }),
    remove: (domain, name) => {
      const key = keyOf({ domain: normalizeDomain(domain), name });
      const previous = cookies.get(key);
      if (!previous) return;
      cookies.delete(key);
      if (previous.expires !== null) persist();
    },
  };
};

const isStoredCookie = (value: unknown): value is StoredCookie => {
  if (!value || typeof value !== "object") return false;
  const cookie = value as Record<string, unknown>;
  return (
    typeof cookie.name === "string" &&
    typeof cookie.value === "string" &&
    typeof cookie.domain === "string" &&
    typeof cookie.hostOnly === "boolean" &&
    (cookie.expires === null || typeof cookie.expires === "number")
  );
};

/** JSON 파일 하나에 저장한다. 읽기 실패나 깨진 내용은 빈 목록으로 본다 */
export const createFileCookieStorage = (filePath: string): CookieStorage => ({
  load: () => {
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
      return Array.isArray(parsed) ? parsed.filter(isStoredCookie) : [];
    } catch {
      return [];
    }
  },
  save: (cookies) => {
    mkdirSync(dirname(filePath), { recursive: true });
    // 쓰는 도중 끊겨도 기존 파일이 남도록 옆에 쓰고 이름을 바꾼다
    const temporary = `${filePath}.tmp`;
    writeFileSync(temporary, JSON.stringify(cookies));
    renameSync(temporary, filePath);
  },
});
