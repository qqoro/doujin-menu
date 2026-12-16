/**
 * e-hentai 전용 Electron 세션.
 *
 * - 요청은 이 세션의 fetch(크롬 네트워크)로 보낸다. Node fetch는 이 PC에서 e-hentai.org에 닿지 못한다.
 * - 쿠키 저장소도 이 세션 것을 쓴다. 서버가 발급하는 igneous를 크롬이 알아서 보관·전송한다.
 * - 기본 세션과 분리해 두어 렌더러 쪽 요청에 로그인 쿠키가 섞이지 않는다.
 */
import { session } from "electron";
import { createEhClient, type EhClient } from "./client.js";
import { EH_COOKIE_DOMAINS, type EhCookies } from "./cookies.js";

const PARTITION = "persist:ehentai";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

export const getEhSession = (): Electron.Session =>
  session.fromPartition(PARTITION);

const urlFor = (domain: string) => `https://${domain.replace(/^\./, "")}/`;

/** 저장된 로그인 쿠키를 세션 쿠키 저장소에 맞춘다. null이면 지운다 */
export const syncEhCookies = async (
  cookies: EhCookies | null,
): Promise<void> => {
  const jar = getEhSession().cookies;
  const expirationDate = Math.floor(Date.now() / 1000) + ONE_YEAR_SECONDS;

  for (const domain of EH_COOKIE_DOMAINS) {
    const url = urlFor(domain);
    if (!cookies) {
      for (const name of ["ipb_member_id", "ipb_pass_hash", "igneous"]) {
        await jar.remove(url, name);
      }
      continue;
    }
    for (const [name, value] of [
      ["ipb_member_id", cookies.memberId],
      ["ipb_pass_hash", cookies.passHash],
    ] as const) {
      await jar.set({
        url,
        domain,
        name,
        value,
        path: "/",
        secure: true,
        expirationDate,
      });
    }
  }
  // 바로 디스크에 쓰지 않으면 앱을 닫을 때 쿠키가 사라질 수 있다
  await jar.flushStore();
};

/** exhentai.org가 발급한 igneous. "mystery"면 EX 접근 권한이 없는 계정이다 */
export const readIgneous = async (): Promise<string | null> => {
  const found = await getEhSession().cookies.get({
    domain: "exhentai.org",
    name: "igneous",
  });
  return found[0]?.value ?? null;
};

let client: EhClient | null = null;

export const getEhClient = (): EhClient => {
  client ??= createEhClient({
    fetch: (url, init) => getEhSession().fetch(url, init),
  });
  return client;
};
