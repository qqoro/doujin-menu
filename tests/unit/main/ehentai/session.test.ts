import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reply = (status = 200, headers: Record<string, string> = {}) => ({
  status,
  headers: new Headers(headers),
  arrayBuffer: async () => new ArrayBuffer(0),
});

const clients = vi.hoisted(() => ({
  http3: { fetch: vi.fn() },
  plain: { fetch: vi.fn() },
  jar: null as null | { setCookie(cookie: string, url: string): void },
}));

vi.mock(
  "../../../../src/main/services/ehentai/transport.js",
  async (original) => ({
    ...(await original<
      typeof import("../../../../src/main/services/ehentai/transport.js")
    >()),
    createImpitClients: (jar: {
      setCookie(cookie: string, url: string): void;
    }) => {
      clients.jar = jar;
      return { http3: clients.http3, plain: clients.plain };
    },
  }),
);

type Session =
  typeof import("../../../../src/main/services/ehentai/session.js");

let userData: string;
let session: Session;

const cookieFile = () => join(userData, "ehentai-cookies.json");
const readSaved = (): {
  name: string;
  value: string;
  domain: string;
}[] => JSON.parse(readFileSync(cookieFile(), "utf8"));

/** 재시작처럼 모듈을 새로 불러온다 */
const loadSession = async (): Promise<Session> => {
  vi.resetModules();
  const { installTestPlatform } =
    await import("../../../../src/main/platform/test-utils.js");
  installTestPlatform({
    paths: {
      userData,
      temp: join(userData, "temp"),
      logs: join(userData, "logs"),
      logFile: join(userData, "logs", "main.log"),
      migrations: join(userData, "migrations"),
    },
  });
  return import("../../../../src/main/services/ehentai/session.js");
};

describe("EX 세션", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    clients.http3.fetch.mockResolvedValue(reply());
    clients.plain.fetch.mockResolvedValue(reply());
    userData = mkdtempSync(join(tmpdir(), "eh-session-"));
    session = await loadSession();
  });

  it("syncEhCookies는 두 도메인에 로그인 쿠키를 넣고 파일에 남긴다", async () => {
    await session.syncEhCookies({ memberId: "123", passHash: "abc" });

    expect(
      readSaved()
        .map((c) => `${c.domain}:${c.name}=${c.value}`)
        .sort(),
    ).toEqual([
      "e-hentai.org:ipb_member_id=123",
      "e-hentai.org:ipb_pass_hash=abc",
      "exhentai.org:ipb_member_id=123",
      "exhentai.org:ipb_pass_hash=abc",
    ]);
  });

  it("syncEhCookies(null)은 로그인 쿠키와 igneous를 지운다", async () => {
    await session.syncEhCookies({ memberId: "123", passHash: "abc" });
    // 전송은 첫 요청 때 만들어진다
    await session
      .getEhClient()
      .request("https://exhentai.org/", { paced: false });
    clients.jar!.setCookie(
      "igneous=xyz; Max-Age=3600; domain=.exhentai.org",
      "https://exhentai.org/",
    );
    expect(await session.readIgneous()).toBe("xyz");

    await session.syncEhCookies(null);

    expect(readSaved()).toEqual([]);
    expect(await session.readIgneous()).toBeNull();
  });

  it("EX가 발급한 igneous는 재시작 뒤에도 읽힌다", async () => {
    await session.syncEhCookies({ memberId: "123", passHash: "abc" });
    // 전송은 첫 요청 때 만들어진다
    await session
      .getEhClient()
      .request("https://exhentai.org/", { paced: false });
    clients.jar!.setCookie(
      "igneous=xyz; Max-Age=3600; domain=.exhentai.org",
      "https://exhentai.org/",
    );

    const restarted = await loadSession();

    expect(await restarted.readIgneous()).toBe("xyz");
  });

  it("권한 없는 계정의 igneous=mystery를 그대로 돌려준다", async () => {
    writeFileSync(
      cookieFile(),
      JSON.stringify([
        {
          name: "igneous",
          value: "mystery",
          domain: "exhentai.org",
          hostOnly: false,
          expires: Date.now() + 60_000,
        },
      ]),
    );
    session = await loadSession();

    expect(await session.readIgneous()).toBe("mystery");
  });

  it("쿠키 파일이 깨져 있어도 시작하고, 다시 넣으면 채워진다", async () => {
    writeFileSync(cookieFile(), '[{"name":');
    session = await loadSession();

    expect(await session.readIgneous()).toBeNull();

    await session.syncEhCookies({ memberId: "1", passHash: "a" });

    expect(readSaved()).toHaveLength(4);
  });

  it("getEhClient의 요청은 User-Agent를 붙여 전송으로 나간다", async () => {
    const { EH_USER_AGENT } =
      await import("../../../../src/main/services/ehentai/client.js");

    await session
      .getEhClient()
      .request("https://exhentai.org/", { paced: false });

    expect(clients.plain.fetch).toHaveBeenCalledTimes(1);
    expect(clients.plain.fetch.mock.calls[0][1].headers["user-agent"]).toBe(
      EH_USER_AGENT,
    );
    expect(clients.http3.fetch).not.toHaveBeenCalled();
  });

  it("e-hentai.org 요청은 HTTP/3 인스턴스로 나간다", async () => {
    await session
      .getEhClient()
      .request("https://e-hentai.org/home.php", { paced: false });

    expect(clients.http3.fetch).toHaveBeenCalledTimes(1);
    expect(clients.http3.fetch.mock.calls[0][1].forceHttp3).toBe(true);
    expect(clients.plain.fetch).not.toHaveBeenCalled();
  });

  it("getEhClient는 같은 클라이언트를 돌려준다(페이스 줄이 하나여야 한다)", () => {
    expect(session.getEhClient()).toBe(session.getEhClient());
  });

  it("requestOriginalRedirect는 리디렉션 주소를 돌려준다", async () => {
    clients.plain.fetch.mockResolvedValue(
      reply(302, { location: "https://abc.hath.network/om/1/x.png" }),
    );

    expect(
      await session.requestOriginalRedirect(
        "https://exhentai.org/fullimg/1/2/x.png",
      ),
    ).toEqual({ kind: "location", url: "https://abc.hath.network/om/1/x.png" });
  });

  it("removeLegacyEhPartition은 옛 세션 폴더를 지우고, 없어도 던지지 않는다", async () => {
    const legacy = join(userData, "Partitions", "ehentai");
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, "Cookies"), "x");

    await session.removeLegacyEhPartition();

    expect(existsSync(legacy)).toBe(false);
    await expect(session.removeLegacyEhPartition()).resolves.toBeUndefined();
  });
});
