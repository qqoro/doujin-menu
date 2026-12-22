import { describe, expect, it, vi } from "vitest";

// 핸들러 모듈이 불러오는 Electron·설정 저장소는 이 테스트에서 쓰지 않는다
vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() }, session: {} }));
vi.mock("../../../../src/main/handlers/configHandler.js", () => ({
  store: { get: vi.fn(), set: vi.fn() },
}));

const { checkEhConnection } =
  await import("../../../../src/main/handlers/ehentaiHandler.js");
const { createEhClient } =
  await import("../../../../src/main/services/ehentai/client.js");

const clientReturning = (respond: () => Response | Error) =>
  createEhClient({
    fetch: async () => {
      const result = respond();
      if (result instanceof Error) throw result;
      return result;
    },
    sleep: async () => undefined,
  });

const listPage = () =>
  new Response('<table class="itg gltc"></table>', {
    status: 200,
    headers: { "Cache-Control": "private" },
  });

describe("checkEhConnection", () => {
  it("쿠키가 없으면 noCookie", async () => {
    expect(
      await checkEhConnection({
        client: clientReturning(listPage),
        hasCookie: false,
        readIgneous: async () => null,
      }),
    ).toBe("noCookie");
  });

  it("리디렉션이면 invalidCookie", async () => {
    expect(
      await checkEhConnection({
        client: clientReturning(
          () =>
            new Response(null, {
              status: 302,
              headers: { Location: "https://e-hentai.org/" },
            }),
        ),
        hasCookie: true,
        readIgneous: async () => null,
      }),
    ).toBe("invalidCookie");
  });

  it("빈 본문만 오면 invalidCookie", async () => {
    expect(
      await checkEhConnection({
        client: clientReturning(() => new Response("", { status: 200 })),
        hasCookie: true,
        readIgneous: async () => null,
      }),
    ).toBe("invalidCookie");
  });

  it("빈 본문이고 igneous가 mystery면 sadPanda", async () => {
    expect(
      await checkEhConnection({
        client: clientReturning(() => new Response("", { status: 200 })),
        hasCookie: true,
        readIgneous: async () => "mystery",
      }),
    ).toBe("sadPanda");
  });

  it("igneous가 mystery면 sadPanda", async () => {
    expect(
      await checkEhConnection({
        client: clientReturning(listPage),
        hasCookie: true,
        readIgneous: async () => "mystery",
      }),
    ).toBe("sadPanda");
  });

  it("목록 페이지가 오면 ok", async () => {
    expect(
      await checkEhConnection({
        client: clientReturning(listPage),
        hasCookie: true,
        readIgneous: async () => "abc123",
      }),
    ).toBe("ok");
  });

  it("목록이 아닌 페이지면 failed", async () => {
    expect(
      await checkEhConnection({
        client: clientReturning(
          () =>
            new Response("<html>maintenance</html>", {
              status: 200,
              headers: { "Cache-Control": "private" },
            }),
        ),
        hasCookie: true,
        readIgneous: async () => "abc",
      }),
    ).toBe("failed");
  });

  it("요청이 실패하면 failed", async () => {
    expect(
      await checkEhConnection({
        client: clientReturning(() => new Error("boom")),
        hasCookie: true,
        readIgneous: async () => null,
      }),
    ).toBe("failed");
  });
});
