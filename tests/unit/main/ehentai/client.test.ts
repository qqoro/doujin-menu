import { describe, expect, it } from "vitest";
import {
  createEhClient,
  EH_USER_AGENT,
  type FetchLike,
} from "../../../../src/main/services/ehentai/client.js";
import { EhError } from "../../../../src/main/services/ehentai/errors.js";

/** 가상 시계. sleep은 시간만 앞당기고 바로 돌아온다 */
const makeClock = () => {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
};

const makeFetch = (
  respond: (call: number) => Response | Error,
  clock: { now: () => number },
) => {
  const calls: { url: string; init?: RequestInit; at: number }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init, at: clock.now() });
    const result = respond(calls.length);
    if (result instanceof Error) throw result;
    return result;
  };
  return { fetch, calls };
};

const ok = () => new Response("<html>ok</html>", { status: 200 });

describe("createEhClient", () => {
  it("페이스 요청 두 개를 동시에 보내도 시작 간격이 1000ms 이상이다", async () => {
    const clock = makeClock();
    const { fetch, calls } = makeFetch(ok, clock);
    const client = createEhClient({ fetch, ...clock });

    await Promise.all([client.request("a"), client.request("b")]);

    expect(calls.map((c) => c.url)).toEqual(["a", "b"]);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(1000);
  });

  it("paced:false는 기다리지 않는다", async () => {
    const clock = makeClock();
    const { fetch, calls } = makeFetch(ok, clock);
    const client = createEhClient({ fetch, ...clock });

    await Promise.all([
      client.request("a", { paced: false }),
      client.request("b", { paced: false }),
    ]);

    expect(calls[0].at).toBe(calls[1].at);
  });

  it("연결 리셋은 한 번 다시 시도한다", async () => {
    const clock = makeClock();
    const { fetch, calls } = makeFetch(
      (n) => (n === 1 ? new Error("net::ERR_CONNECTION_RESET") : ok()),
      clock,
    );
    const client = createEhClient({ fetch, ...clock });

    const res = await client.request("a");

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it("리셋이 두 번이면 던진다", async () => {
    const clock = makeClock();
    const { fetch, calls } = makeFetch(
      () => new Error("read ECONNRESET"),
      clock,
    );
    const client = createEhClient({ fetch, ...clock });

    await expect(client.request("a")).rejects.toThrow("ECONNRESET");
    expect(calls).toHaveLength(2);
  });

  it.each(["ConnectError", "ReadError"])(
    "impit의 %s(연결 끊김)도 한 번 다시 시도한다",
    async (name) => {
      const clock = makeClock();
      const dropped = Object.assign(new Error("connection closed"), { name });
      const { fetch, calls } = makeFetch(
        (n) => (n === 1 ? dropped : ok()),
        clock,
      );
      const client = createEhClient({ fetch, ...clock });

      const res = await client.request("a");

      expect(res.status).toBe(200);
      expect(calls).toHaveLength(2);
    },
  );

  it("impit의 시간 초과는 다시 시도하지 않는다", async () => {
    const clock = makeClock();
    const timedOut = Object.assign(new Error("timed out"), {
      name: "ConnectTimeout",
    });
    const { fetch, calls } = makeFetch(() => timedOut, clock);
    const client = createEhClient({ fetch, ...clock });

    await expect(client.request("a")).rejects.toThrow("timed out");
    expect(calls).toHaveLength(1);
  });

  it("다른 오류는 다시 시도하지 않는다", async () => {
    const clock = makeClock();
    const { fetch, calls } = makeFetch(() => new Error("boom"), clock);
    const client = createEhClient({ fetch, ...clock });

    await expect(client.request("a")).rejects.toThrow("boom");
    expect(calls).toHaveLength(1);
  });

  it("앞 요청이 실패해도 다음 요청은 계속 간격을 지킨다", async () => {
    const clock = makeClock();
    const { fetch, calls } = makeFetch(
      (n) => (n === 1 ? new Error("boom") : ok()),
      clock,
    );
    const client = createEhClient({ fetch, ...clock });

    await expect(client.request("a")).rejects.toThrow("boom");
    await client.request("b");

    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(1000);
  });

  it("getHtml은 판다 응답에 EhError(sadPanda)를 던진다", async () => {
    const clock = makeClock();
    const { fetch } = makeFetch(() => new Response("", { status: 200 }), clock);
    const client = createEhClient({ fetch, ...clock });

    const error = await client.getHtml("a").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EhError);
    expect((error as EhError).problem.kind).toBe("sadPanda");
  });

  it("getHtml은 정상 페이지의 본문을 돌려준다", async () => {
    const clock = makeClock();
    const { fetch } = makeFetch(ok, clock);
    const client = createEhClient({ fetch, ...clock });

    await expect(client.getHtml("a")).resolves.toBe("<html>ok</html>");
  });

  it("User-Agent를 붙이고 paced는 fetch에 넘기지 않는다", async () => {
    const clock = makeClock();
    const { fetch, calls } = makeFetch(ok, clock);
    const client = createEhClient({ fetch, ...clock });

    await client.request("a", { paced: true, headers: { Referer: "r" } });

    const headers = new Headers(calls[0].init?.headers);
    expect(headers.get("User-Agent")).toBe(EH_USER_AGENT);
    expect(headers.get("Referer")).toBe("r");
    expect(calls[0].init).not.toHaveProperty("paced");
  });
});
