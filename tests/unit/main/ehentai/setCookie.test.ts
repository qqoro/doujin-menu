import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => new Map<string, unknown>());

vi.mock("../../../../src/main/handlers/configHandler.js", () => ({
  store: {
    get: (key: string, fallback?: unknown) => config.get(key) ?? fallback,
    set: (key: string, value: unknown) => config.set(key, value),
  },
}));

const OLD = "ipb_member_id=1; ipb_pass_hash=old";
const NEW = "ipb_member_id=2; ipb_pass_hash=new";

/** 앞선 계정으로 mystery를 받아 둔 상태에서 앱을 켠다 */
const startWithMystery = async () => {
  vi.resetModules();
  const userData = mkdtempSync(join(tmpdir(), "eh-set-cookie-"));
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
  const { createEhCookieJar, createFileCookieStorage } =
    await import("../../../../src/main/services/ehentai/cookieJar.js");
  createEhCookieJar(
    createFileCookieStorage(join(userData, "ehentai-cookies.json")),
  ).set(".exhentai.org", "igneous", "mystery");
  config.set("ehentaiCookie", OLD);

  const handler =
    await import("../../../../src/main/handlers/ehentaiHandler.js");
  const session =
    await import("../../../../src/main/services/ehentai/session.js");
  return { ...handler, ...session };
};

describe("ExHentai 쿠키 저장", () => {
  beforeEach(() => config.clear());

  it("새 쿠키를 저장하면 앞서 받은 igneous를 버린다", async () => {
    const app = await startWithMystery();
    expect(await app.readIgneous()).toBe("mystery");

    expect(await app.handleSetEhentaiCookie(NEW)).toEqual({ success: true });

    expect(await app.readIgneous()).toBeNull();
    expect(config.get("ehentaiCookie")).toBe(NEW);
  });

  it("앱을 켤 때 쿠키를 맞추는 것으로는 igneous를 버리지 않는다", async () => {
    const app = await startWithMystery();

    await app.restoreEhCookies();

    expect(await app.readIgneous()).toBe("mystery");
  });

  it("형식이 틀린 쿠키는 저장하지 않고 igneous도 그대로 둔다", async () => {
    const app = await startWithMystery();

    expect((await app.handleSetEhentaiCookie("abc")).success).toBe(false);

    expect(await app.readIgneous()).toBe("mystery");
    expect(config.get("ehentaiCookie")).toBe(OLD);
  });
});
