/**
 * EX 요청에 쓰는 쿠키 저장소와 전송을 한 벌로 묶는다.
 *
 * - 쿠키는 userData의 파일에 둔다. EX가 발급하는 igneous가 재시작 뒤에도 남아야 한다.
 * - 클라이언트는 하나만 만든다. 요청 간격을 지키는 줄이 클라이언트마다 따로 있기 때문이다.
 */
import fs from "fs/promises";
import path from "path";
import { log, platform } from "../../platform/index.js";
import { createEhClient, type EhClient } from "./client.js";
import {
  createEhCookieJar,
  createFileCookieStorage,
  type EhCookieJar,
} from "./cookieJar.js";
import { EH_COOKIE_DOMAINS, type EhCookies } from "./cookies.js";
import type { OriginalRedirect } from "./originals.js";
import {
  createEhTransport,
  createImpitClients,
  type EhTransport,
} from "./transport.js";

const COOKIE_FILE = "ehentai-cookies.json";
const LOGIN_COOKIE_NAMES = ["ipb_member_id", "ipb_pass_hash"] as const;

let jar: EhCookieJar | null = null;
let transport: EhTransport | null = null;
let client: EhClient | null = null;

const getJar = (): EhCookieJar => {
  jar ??= createEhCookieJar(
    createFileCookieStorage(path.join(platform().paths.userData, COOKIE_FILE)),
    Date.now,
    (error) => log.warn("[ehentai] 쿠키 파일을 쓰지 못했습니다:", error),
  );
  return jar;
};

const getTransport = (): EhTransport => {
  transport ??= createEhTransport(createImpitClients(getJar()));
  return transport;
};

/** 저장된 로그인 쿠키를 쿠키 저장소에 맞춘다. null이면 지운다 */
export const syncEhCookies = async (
  cookies: EhCookies | null,
): Promise<void> => {
  const target = getJar();
  for (const domain of EH_COOKIE_DOMAINS) {
    if (!cookies) {
      for (const name of [...LOGIN_COOKIE_NAMES, "igneous"]) {
        target.remove(domain, name);
      }
      continue;
    }
    target.set(domain, "ipb_member_id", cookies.memberId);
    target.set(domain, "ipb_pass_hash", cookies.passHash);
  }
};

/** exhentai.org가 발급한 igneous. "mystery"면 EX 접근 권한이 없는 계정이다 */
export const readIgneous = async (): Promise<string | null> =>
  getJar().get("exhentai.org", "igneous");

export const getEhClient = (): EhClient => {
  client ??= createEhClient({
    fetch: (url, init) => getTransport().fetch(url, init),
  });
  return client;
};

/** 원본 링크(/fullimg/...)가 돌려주는 리디렉션 주소만 읽는다 */
export const requestOriginalRedirect = (
  url: string,
): Promise<OriginalRedirect> => getTransport().requestOriginalRedirect(url);

/** 1.32까지 쿠키를 두던 폴더. 로그인 쿠키가 든 채로 남으므로 치운다 */
export const removeLegacyEhPartition = async (): Promise<void> => {
  await fs
    .rm(path.join(platform().paths.userData, "Partitions", "ehentai"), {
      recursive: true,
      force: true,
    })
    .catch(() => undefined);
};
