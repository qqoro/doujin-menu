import { describe, expect, it, vi } from "vitest";
import { classifyOriginalRedirect } from "../../../../src/main/services/ehentai/originals.js";
import {
  createEhTransport,
  needsHttp3,
  type ImpitLike,
} from "../../../../src/main/services/ehentai/transport.js";

interface Reply {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}

/** 주소별로 정해 둔 응답을 돌려주는 가짜 impit 인스턴스 */
const fakeClient = (replies: Reply | Record<string, Reply>) => {
  const byUrl = "status" in replies ? null : replies;
  return {
    fetch: vi.fn<ImpitLike["fetch"]>(async (url) => {
      const reply = byUrl ? byUrl[url] : (replies as Reply);
      if (!reply) throw new Error(`예상하지 못한 요청: ${url}`);
      return {
        status: reply.status,
        headers: new Headers(reply.headers),
        arrayBuffer: async () =>
          new TextEncoder().encode(reply.body ?? "").buffer as ArrayBuffer,
      };
    }),
  };
};

const unused = () => fakeClient({});

describe("needsHttp3", () => {
  it("e-hentai.org 한 호스트만 해당한다", () => {
    expect(needsHttp3("https://e-hentai.org/home.php")).toBe(true);
    expect(needsHttp3("https://E-Hentai.org/")).toBe(true);
    expect(needsHttp3("https://exhentai.org/")).toBe(false);
    expect(needsHttp3("https://s.exhentai.org/api.php")).toBe(false);
    expect(needsHttp3("https://note-hentai.org/")).toBe(false);
    expect(needsHttp3("not a url")).toBe(false);
  });

  it("QUIC을 못 하는 하위 도메인은 강제하지 않는다", () => {
    expect(needsHttp3("https://api.e-hentai.org/api.php")).toBe(false);
    expect(needsHttp3("https://forums.e-hentai.org/")).toBe(false);
  });
});

describe("EX 전송", () => {
  it("e-hentai.org 요청은 http3 인스턴스로 강제해서 보낸다", async () => {
    const http3 = fakeClient({ status: 200, body: "home" });
    const plain = unused();
    const transport = createEhTransport({ http3, plain });

    const response = await transport.fetch("https://e-hentai.org/home.php", {
      headers: new Headers({ "User-Agent": "UA" }),
    });

    expect(await response.text()).toBe("home");
    expect(http3.fetch).toHaveBeenCalledWith("https://e-hentai.org/home.php", {
      method: "GET",
      headers: { "user-agent": "UA" },
      body: undefined,
      redirect: "manual",
      forceHttp3: true,
    });
    expect(plain.fetch).not.toHaveBeenCalled();
  });

  it("그 밖의 요청은 일반 인스턴스로 보내고 method와 body를 넘긴다", async () => {
    const http3 = unused();
    const plain = fakeClient({
      status: 200,
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    const response = await createEhTransport({ http3, plain }).fetch(
      "https://s.exhentai.org/api.php",
      { method: "POST", body: '{"method":"gdata"}' },
    );

    expect(response.ok).toBe(true);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(plain.fetch).toHaveBeenCalledWith("https://s.exhentai.org/api.php", {
      method: "POST",
      headers: {},
      body: '{"method":"gdata"}',
      redirect: "manual",
      forceHttp3: undefined,
    });
    expect(http3.fetch).not.toHaveBeenCalled();
  });

  it("응답의 url은 요청한 주소다", async () => {
    const plain = fakeClient({ status: 200 });

    const response = await createEhTransport({ http3: unused(), plain }).fetch(
      "https://exhentai.org/g/1/a/",
    );

    expect(response.url).toBe("https://exhentai.org/g/1/a/");
  });

  describe("리디렉션 따라가기", () => {
    it("따라간 뒤의 url은 최종 주소다(509.gif로 돌려보낸 것을 알아챌 수 있어야 한다)", async () => {
      const plain = fakeClient({
        "https://abc.hath.network/h/x.jpg": {
          status: 302,
          headers: { location: "https://ehgt.org/g/509.gif" },
        },
        "https://ehgt.org/g/509.gif": { status: 200, body: "gif" },
      });

      const response = await createEhTransport({
        http3: unused(),
        plain,
      }).fetch("https://abc.hath.network/h/x.jpg");

      expect(response.url).toBe("https://ehgt.org/g/509.gif");
      expect(await response.text()).toBe("gif");
      expect(plain.fetch).toHaveBeenCalledTimes(2);
    });

    it("홉마다 인스턴스를 다시 고른다: exhentai.org에서 e-hentai.org로 넘어가면 HTTP/3", async () => {
      const plain = fakeClient({
        "https://exhentai.org/": {
          status: 302,
          headers: { location: "https://e-hentai.org/bounce_login.php" },
        },
      });
      const http3 = fakeClient({
        "https://e-hentai.org/bounce_login.php": { status: 200, body: "login" },
      });

      const response = await createEhTransport({ http3, plain }).fetch(
        "https://exhentai.org/",
      );

      expect(await response.text()).toBe("login");
      expect(response.url).toBe("https://e-hentai.org/bounce_login.php");
      expect(http3.fetch.mock.calls[0][1]).toMatchObject({ forceHttp3: true });
      expect(plain.fetch.mock.calls[0][1]).toMatchObject({
        forceHttp3: undefined,
      });
    });

    it("e-hentai.org에서 다른 호스트로 넘어가면 HTTP/3 강제를 푼다", async () => {
      const http3 = fakeClient({
        "https://e-hentai.org/x": {
          status: 302,
          headers: { location: "https://exhentai.org/y" },
        },
      });
      const plain = fakeClient({
        "https://exhentai.org/y": { status: 200, body: "y" },
      });

      const response = await createEhTransport({ http3, plain }).fetch(
        "https://e-hentai.org/x",
      );

      expect(await response.text()).toBe("y");
      expect(plain.fetch.mock.calls[0][1]).toMatchObject({
        forceHttp3: undefined,
      });
    });

    it("상대 Location은 현재 주소 기준으로 푼다", async () => {
      const plain = fakeClient({
        "https://exhentai.org/a/b": {
          status: 302,
          headers: { location: "/c?d=1" },
        },
        "https://exhentai.org/c?d=1": { status: 200, body: "c" },
      });

      const response = await createEhTransport({
        http3: unused(),
        plain,
      }).fetch("https://exhentai.org/a/b");

      expect(response.url).toBe("https://exhentai.org/c?d=1");
    });

    it("POST가 302를 받으면 본문 없이 GET으로 따라간다", async () => {
      const plain = fakeClient({
        "https://exhentai.org/post": {
          status: 302,
          headers: { location: "https://exhentai.org/done" },
        },
        "https://exhentai.org/done": { status: 200 },
      });

      await createEhTransport({ http3: unused(), plain }).fetch(
        "https://exhentai.org/post",
        {
          method: "POST",
          body: "a=1",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
        },
      );

      expect(plain.fetch.mock.calls[1]).toEqual([
        "https://exhentai.org/done",
        {
          method: "GET",
          headers: {},
          body: undefined,
          redirect: "manual",
          forceHttp3: undefined,
        },
      ]);
    });

    it("307은 method와 본문을 유지한다", async () => {
      const plain = fakeClient({
        "https://exhentai.org/post": {
          status: 307,
          headers: { location: "https://exhentai.org/again" },
        },
        "https://exhentai.org/again": { status: 200 },
      });

      await createEhTransport({ http3: unused(), plain }).fetch(
        "https://exhentai.org/post",
        { method: "POST", body: "a=1" },
      );

      expect(plain.fetch.mock.calls[1][1]).toMatchObject({
        method: "POST",
        body: "a=1",
      });
    });

    it("끝없이 돌려보내면 던진다", async () => {
      const plain = fakeClient({
        status: 302,
        headers: { location: "https://exhentai.org/loop" },
      });

      await expect(
        createEhTransport({ http3: unused(), plain }).fetch(
          "https://exhentai.org/loop",
        ),
      ).rejects.toThrow("리디렉션이 너무 많습니다");
      expect(plain.fetch).toHaveBeenCalledTimes(11);
    });

    it("Location 없는 3xx는 그대로 돌려준다", async () => {
      const plain = fakeClient({ status: 302 });

      const response = await createEhTransport({
        http3: unused(),
        plain,
      }).fetch("https://exhentai.org/");

      expect(response.status).toBe(302);
      expect(plain.fetch).toHaveBeenCalledTimes(1);
    });

    it("redirect: manual이면 따라가지 않고 본문 없는 3xx를 돌려준다", async () => {
      const plain = fakeClient({
        status: 302,
        headers: { location: "https://e-hentai.org/" },
        body: "ignored",
      });

      const response = await createEhTransport({
        http3: unused(),
        plain,
      }).fetch("https://exhentai.org/", { redirect: "manual" });

      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("https://e-hentai.org/");
      expect(await response.text()).toBe("");
      expect(plain.fetch).toHaveBeenCalledTimes(1);
    });

    it("redirect: error이면 리디렉션에서 던진다", async () => {
      const plain = fakeClient({
        status: 302,
        headers: { location: "https://exhentai.org/x" },
      });

      await expect(
        createEhTransport({ http3: unused(), plain }).fetch(
          "https://exhentai.org/",
          { redirect: "error" },
        ),
      ).rejects.toThrow(TypeError);
    });
  });

  it("본문을 가질 수 없는 상태(204, 304)도 Response로 만든다", async () => {
    for (const status of [204, 304]) {
      const response = await createEhTransport({
        http3: unused(),
        plain: fakeClient({ status }),
      }).fetch("https://exhentai.org/");
      expect(response.status).toBe(status);
    }
  });

  it("오류 상태는 ok가 false이고 본문을 읽을 수 있다", async () => {
    const plain = fakeClient({ status: 509, body: "bandwidth exceeded" });

    const response = await createEhTransport({ http3: unused(), plain }).fetch(
      "https://abc.hath.network/h/x.jpg",
    );

    expect(response.ok).toBe(false);
    expect(response.status).toBe(509);
    expect(await response.text()).toBe("bandwidth exceeded");
  });

  it("이미지 본문이 바이트 그대로 온다", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0x00, 0x10]);
    const plain = {
      fetch: vi.fn<ImpitLike["fetch"]>(async () => ({
        status: 200,
        headers: new Headers({ "content-type": "image/jpeg" }),
        arrayBuffer: async () => bytes.buffer as ArrayBuffer,
      })),
    };

    const response = await createEhTransport({ http3: unused(), plain }).fetch(
      "https://abc.hath.network/h/x.jpg",
    );

    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
  });

  it("문자열이 아닌 본문은 조용히 버리지 않고 던진다", async () => {
    await expect(
      createEhTransport({
        http3: unused(),
        plain: fakeClient({ status: 200 }),
      }).fetch("https://exhentai.org/", {
        method: "POST",
        body: new Uint8Array([1]),
      }),
    ).rejects.toThrow(TypeError);
  });

  describe("원본 링크", () => {
    it("리디렉션 주소를 분류해 돌려주고 따라가지 않는다", async () => {
      const target = "https://abc.hath.network/om/1/x.png";
      const plain = fakeClient({ status: 302, headers: { location: target } });

      const result = await createEhTransport({
        http3: unused(),
        plain,
      }).requestOriginalRedirect("https://exhentai.org/fullimg/1/2/x.png");

      expect(result).toEqual(classifyOriginalRedirect(target));
      expect(plain.fetch).toHaveBeenCalledTimes(1);
    });

    it("상대 Location은 요청 주소 기준의 절대 주소로 돌려준다", async () => {
      const plain = fakeClient({
        status: 302,
        headers: { location: "/om/1/x.png" },
      });

      expect(
        await createEhTransport({
          http3: unused(),
          plain,
        }).requestOriginalRedirect("https://exhentai.org/fullimg/1/2/x.png"),
      ).toEqual({ kind: "location", url: "https://exhentai.org/om/1/x.png" });
    });

    it("리디렉션이 아니면 본문과 함께 denied", async () => {
      const plain = fakeClient({
        status: 200,
        body: "Downloading original files requires GP",
      });

      expect(
        await createEhTransport({
          http3: unused(),
          plain,
        }).requestOriginalRedirect("https://exhentai.org/fullimg/1/2/x.png"),
      ).toEqual({
        kind: "denied",
        body: "Downloading original files requires GP",
      });
    });

    it("Location 없는 3xx도 denied로 본다", async () => {
      expect(
        await createEhTransport({
          http3: unused(),
          plain: fakeClient({ status: 302 }),
        }).requestOriginalRedirect("https://exhentai.org/fullimg/1/2/x.png"),
      ).toEqual({ kind: "denied", body: "" });
    });
  });
});
