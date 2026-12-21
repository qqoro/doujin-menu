import { describe, expect, it, vi } from "vitest";

const created = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock("impit", () => ({
  Impit: class {
    constructor(options: Record<string, unknown>) {
      created.push(options);
    }
  },
}));

const { createImpitClients } =
  await import("../../../../src/main/services/ehentai/transport.js");

describe("impit 인스턴스 만들기", () => {
  it("HTTP/3용과 일반용 둘을 같은 쿠키 저장소로 만든다", () => {
    const jar = {
      setCookie: vi.fn(),
      getCookieString: vi.fn(() => "a=1"),
      get: vi.fn(),
      set: vi.fn(),
      remove: vi.fn(),
    };

    createImpitClients(jar);

    expect(created).toHaveLength(2);
    const [http3, plain] = created;
    expect(http3).toMatchObject({
      browser: "chrome",
      timeout: 120_000,
      http3: true,
    });
    expect(plain).toMatchObject({ browser: "chrome", timeout: 120_000 });
    expect(plain.http3).toBeUndefined();

    for (const options of created) {
      const cookieJar = options.cookieJar as {
        setCookie(cookie: string, url: string): void;
        getCookieString(url: string): string;
      };
      cookieJar.setCookie("igneous=x", "https://exhentai.org/");
      expect(cookieJar.getCookieString("https://exhentai.org/")).toBe("a=1");
    }
    expect(jar.setCookie).toHaveBeenCalledTimes(2);
    expect(jar.setCookie).toHaveBeenCalledWith(
      "igneous=x",
      "https://exhentai.org/",
    );
    expect(jar.getCookieString).toHaveBeenCalledWith("https://exhentai.org/");
  });
});
