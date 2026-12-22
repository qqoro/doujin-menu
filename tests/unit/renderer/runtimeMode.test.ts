import { beforeEach, describe, expect, it, vi } from "vitest";

type Runtime = typeof import("@/lib/runtime");

const json = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("loadRuntimeMode", () => {
  let runtime: Runtime;

  beforeEach(async () => {
    vi.resetModules();
    runtime = await import("@/lib/runtime");
  });

  it("처음에는 서버가 아니다", () => {
    expect(runtime.IS_SERVER).toBe(false);
  });

  it("비밀번호 방식이라고 하면 서버다", async () => {
    const fetchFn = json({ auth: "password" });

    await runtime.loadRuntimeMode(fetchFn as unknown as typeof fetch, true);

    expect(runtime.IS_SERVER).toBe(true);
    expect(fetchFn).toHaveBeenCalledWith("/api/mode");
  });

  it("연결 코드 방식이면 PC 앱에 붙은 것이다", async () => {
    await runtime.loadRuntimeMode(
      json({ auth: "code" }) as unknown as typeof fetch,
      true,
    );

    expect(runtime.IS_SERVER).toBe(false);
  });

  it.each([
    ["404", json({ error: "x" }, 404)],
    ["모양이 다른 응답", json(["password"])],
    ["null", json(null)],
    [
      "네트워크 오류",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    ],
    ["JSON이 아닌 응답", vi.fn(async () => new Response("<html>"))],
  ])("%s이면 던지지 않고 서버가 아닌 것으로 둔다", async (_name, fetchFn) => {
    await expect(
      runtime.loadRuntimeMode(fetchFn as unknown as typeof fetch, true),
    ).resolves.toBeUndefined();
    expect(runtime.IS_SERVER).toBe(false);
  });

  it("Electron 창에서는 묻지 않는다", async () => {
    const fetchFn = json({ auth: "password" });

    await runtime.loadRuntimeMode(fetchFn as unknown as typeof fetch, false);

    expect(fetchFn).not.toHaveBeenCalled();
    expect(runtime.IS_SERVER).toBe(false);
  });
});
