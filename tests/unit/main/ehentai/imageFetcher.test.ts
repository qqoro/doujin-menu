import { describe, expect, it, vi } from "vitest";
import type { EhOriginalsMode } from "../../../../src/types/ipc.js";
import { createEhClient } from "../../../../src/main/services/ehentai/client.js";
import {
  createEhImageFetcher,
  toEhPageUrls,
  type EhImageFetcherDeps,
} from "../../../../src/main/services/ehentai/imageFetcher.js";
import type { OriginalRedirect } from "../../../../src/main/services/ehentai/originals.js";
import type { EhPageImage } from "../../../../src/main/services/ehentai/parse.js";
import type { EhPageResolver } from "../../../../src/main/services/ehentai/pages.js";

const NOW = Date.parse("2026-12-14T03:00:00Z");
const RECENT = NOW - 24 * 60 * 60 * 1000;

const image = (
  page: number,
  extra: Partial<EhPageImage> = {},
): EhPageImage => ({
  imageUrl: `https://h.hath.network/${page}.webp`,
  nlKey: `nl-${page}`,
  nextImgKey: null,
  originalUrl: `https://exhentai.org/fullimg/1/${page}/k/${page}.png`,
  ...extra,
});

const imageResponse = (type = "image/webp") =>
  new Response(Buffer.from("img"), {
    status: 200,
    headers: { "content-type": type },
  });

const htmlResponse = (body: string) =>
  new Response(body, {
    status: 200,
    headers: { "content-type": "text/html", "cache-control": "private" },
  });

const fakeResolver = (overrides: Partial<EhPageResolver> = {}) => ({
  pageCount: 10,
  resolve: vi.fn(async (page: number) => image(page)),
  reload: vi.fn(async (page: number) =>
    image(page, { imageUrl: `https://other.hath.network/${page}.webp` }),
  ),
  invalidate: vi.fn(),
  ...overrides,
});

const setup = ({
  respond = () => imageResponse(),
  gpBefore = null as number | null,
  readGp = async () => gpBefore as number | null,
  redirect = async (url: string): Promise<OriginalRedirect> => ({
    kind: "location",
    url: url.replace(
      "https://exhentai.org/fullimg",
      "https://o.hath.network:10030/h",
    ),
  }),
  resolver = fakeResolver(),
  postedMs = RECENT,
  mode = "free" as EhOriginalsMode,
}: {
  respond?: (url: string) => Response;
  gpBefore?: number | null;
  readGp?: () => Promise<number | null>;
  redirect?: (url: string) => Promise<OriginalRedirect>;
  resolver?: ReturnType<typeof fakeResolver>;
  postedMs?: number;
  mode?: EhOriginalsMode;
} = {}) => {
  const requested: string[] = [];
  const client = createEhClient({
    fetch: async (url) => {
      requested.push(url);
      return respond(url);
    },
    sleep: async () => undefined,
  });
  const deps: EhImageFetcherDeps = {
    client,
    resolver,
    fetchOriginalRedirect: vi.fn(redirect),
    readGp: vi.fn(readGp),
    pauseOriginals: vi.fn(),
    now: () => NOW,
  };
  const fetcher = createEhImageFetcher({ deps, postedMs, mode, gpBefore });
  return { fetcher, deps, requested, resolver };
};

describe("toEhPageUrls", () => {
  it("장 수만큼 가짜 주소를 만든다", () => {
    expect(toEhPageUrls(3)).toEqual([
      "ehentai-page:1",
      "ehentai-page:2",
      "ehentai-page:3",
    ]);
  });
});

describe("리샘플 받기", () => {
  it("장 주소를 풀어 이미지 서버에서 받는다", async () => {
    const { fetcher, requested } = setup();

    const response = await fetcher.fetch("ehentai-page:2");

    expect(response.ok).toBe(true);
    expect(requested).toEqual(["https://h.hath.network/2.webp"]);
  });

  it("실패한 장은 다음 두 번까지 nl로, 그 뒤로는 새로 푼다", async () => {
    const { fetcher, resolver } = setup({
      respond: () => new Response("", { status: 500 }),
    });

    for (let attempt = 0; attempt < 4; attempt++) {
      await fetcher.fetch("ehentai-page:3");
    }

    expect(resolver.resolve).toHaveBeenCalledTimes(2);
    expect(resolver.reload).toHaveBeenCalledTimes(2);
    expect(resolver.invalidate).toHaveBeenCalledWith(3);
  });

  it("첫 시도에는 nl을 쓰지 않는다", async () => {
    const { fetcher, resolver } = setup();
    await fetcher.fetch("ehentai-page:1");
    expect(resolver.reload).not.toHaveBeenCalled();
  });

  it("509 이미지 주소가 오면 한도로 멈춘다", async () => {
    const { fetcher, requested } = setup({
      resolver: fakeResolver({
        resolve: vi.fn(async (page: number) =>
          image(page, { imageUrl: "https://ehgt.org/g/509.gif" }),
        ),
      }),
    });

    await expect(fetcher.fetch("ehentai-page:1")).rejects.toThrow();
    expect(fetcher.problem).toEqual({ kind: "limit" });
    expect(requested).toEqual([]);
  });

  it("이미지 대신 한도 HTML이 오면 멈춘다", async () => {
    const { fetcher } = setup({
      respond: () =>
        htmlResponse("You have exceeded your image viewing limits."),
    });

    await expect(fetcher.fetch("ehentai-page:1")).rejects.toThrow();
    expect(fetcher.problem).toEqual({ kind: "limit" });
  });

  it("차단 HTML이면 남은 기간과 함께 멈춘다", async () => {
    const { fetcher } = setup({
      respond: () =>
        htmlResponse(
          "Your IP address has been temporarily banned. The ban expires in 2 hours and 5 minutes",
        ),
    });

    await expect(fetcher.fetch("ehentai-page:1")).rejects.toThrow();
    expect(fetcher.problem).toEqual({
      kind: "banned",
      durationMs: (2 * 60 + 5) * 60_000,
    });
  });

  it("알 수 없는 HTML은 그 장만 실패로 본다", async () => {
    const { fetcher } = setup({ respond: () => htmlResponse("<p>?</p>") });

    const response = await fetcher.fetch("ehentai-page:1");

    expect(response.ok).toBe(false);
    expect(fetcher.problem).toBeNull();
  });
});

describe("원본 받기 (off)", () => {
  it("원본을 시도하지 않는다", async () => {
    const { fetcher, deps } = setup({ mode: "off", gpBefore: 1000 });
    await fetcher.fetch("ehentai-page:1");
    expect(deps.fetchOriginalRedirect).not.toHaveBeenCalled();
  });
});

describe("원본 받기 (free)", () => {
  it("GP를 못 읽었으면(gpBefore null) 원본을 시도하지 않는다", async () => {
    const { fetcher, deps } = setup({ gpBefore: null });
    await fetcher.fetch("ehentai-page:1");
    expect(deps.fetchOriginalRedirect).not.toHaveBeenCalled();
    expect(fetcher.originalsActive).toBe(false);
  });

  it("무료가 아니면 원본을 끄고 리샘플로 받는다", async () => {
    const { fetcher, deps, requested } = setup({
      gpBefore: 1000,
      postedMs: NOW - 400 * 24 * 60 * 60 * 1000,
    });

    await fetcher.fetch("ehentai-page:1");

    expect(deps.fetchOriginalRedirect).not.toHaveBeenCalled();
    expect(requested).toEqual(["https://h.hath.network/1.webp"]);
  });

  it("리디렉션 주소의 원본을 받는다", async () => {
    const { fetcher, requested } = setup({
      gpBefore: 1000,
      respond: (url) =>
        url.includes(":10030") ? imageResponse("image/png") : imageResponse(),
    });

    const response = await fetcher.fetch("ehentai-page:1");

    expect(response.headers.get("content-type")).toBe("image/png");
    expect(requested).toEqual(["https://o.hath.network:10030/h/1/1/k/1.png"]);
  });

  it("Location이 없으면 남은 장은 리샘플로 받는다", async () => {
    const { fetcher, deps, requested } = setup({
      gpBefore: 1000,
      redirect: async () => ({ kind: "denied", body: "" }),
    });

    await fetcher.fetch("ehentai-page:1");
    await fetcher.fetch("ehentai-page:2");

    expect(deps.fetchOriginalRedirect).toHaveBeenCalledTimes(1);
    expect(requested).toEqual([
      "https://h.hath.network/1.webp",
      "https://h.hath.network/2.webp",
    ]);
  });

  it("GP 부족 문구면 리샘플로 돌리고 멈추지 않는다", async () => {
    const { fetcher } = setup({
      gpBefore: 1000,
      redirect: async () => ({
        kind: "denied",
        body: "Downloading original files of this gallery requires GP, and you do not have enough.",
      }),
    });

    const response = await fetcher.fetch("ehentai-page:1");

    expect(response.ok).toBe(true);
    expect(fetcher.problem).toBeNull();
    expect(fetcher.originalsActive).toBe(false);
  });

  it("3번째 원본 뒤 GP가 줄었으면 이 갤러리는 리샘플로 받고 원본을 쉰다", async () => {
    const { fetcher, deps } = setup({
      gpBefore: 1000,
      readGp: async () => 990,
    });

    for (let page = 1; page <= 4; page++) {
      await fetcher.fetch(`ehentai-page:${page}`);
    }

    expect(deps.readGp).toHaveBeenCalledTimes(1);
    expect(deps.pauseOriginals).toHaveBeenCalledTimes(1);
    expect(deps.fetchOriginalRedirect).toHaveBeenCalledTimes(3);
    expect(fetcher.originalsActive).toBe(false);
  });

  it("3번째 원본 뒤 GP가 그대로면 원본을 계속 받는다", async () => {
    const { fetcher, deps } = setup({ gpBefore: 1000 });

    for (let page = 1; page <= 4; page++) {
      await fetcher.fetch(`ehentai-page:${page}`);
    }

    expect(deps.pauseOriginals).not.toHaveBeenCalled();
    expect(deps.fetchOriginalRedirect).toHaveBeenCalledTimes(4);
  });

  it("3번째 원본 뒤 GP를 못 읽으면 쉬지 않고 이 갤러리만 원본을 멈춘다", async () => {
    const { fetcher, deps } = setup({
      gpBefore: 1000,
      readGp: async () => null,
    });

    for (let page = 1; page <= 4; page++) {
      await fetcher.fetch(`ehentai-page:${page}`);
    }

    expect(deps.pauseOriginals).not.toHaveBeenCalled();
    expect(deps.fetchOriginalRedirect).toHaveBeenCalledTimes(3);
  });
});

describe("원본 받기 (always)", () => {
  const OLD = NOW - 400 * 24 * 60 * 60 * 1000;
  const NEED_GP =
    "Downloading original files of this gallery requires GP, and you do not have enough.";

  it("무료가 아니어도 GP를 읽지 않고 원본을 받는다", async () => {
    const { fetcher, deps, requested } = setup({
      mode: "always",
      postedMs: OLD,
    });

    for (let page = 1; page <= 4; page++) {
      await fetcher.fetch(`ehentai-page:${page}`);
    }

    expect(deps.readGp).not.toHaveBeenCalled();
    expect(requested.every((url) => url.includes(":10030"))).toBe(true);
  });

  it("원본 링크가 없는 장은 보이는 이미지를 그대로 받는다", async () => {
    const { fetcher, requested } = setup({
      mode: "always",
      resolver: fakeResolver({
        resolve: vi.fn(async (page: number) =>
          image(page, { originalUrl: null }),
        ),
      }),
    });

    const response = await fetcher.fetch("ehentai-page:1");

    expect(response.ok).toBe(true);
    expect(requested).toEqual(["https://h.hath.network/1.webp"]);
  });

  it("리디렉션 단계에서 GP가 모자라면 멈춘다", async () => {
    const { fetcher } = setup({
      mode: "always",
      redirect: async () => ({ kind: "denied", body: NEED_GP }),
    });

    await expect(fetcher.fetch("ehentai-page:1")).rejects.toThrow();
    expect(fetcher.problem).toEqual({ kind: "needGp" });
  });

  it("원본 대신 GP 부족 HTML이 와도 멈춘다", async () => {
    const { fetcher, requested } = setup({
      mode: "always",
      respond: () => htmlResponse(NEED_GP),
    });

    await expect(fetcher.fetch("ehentai-page:1")).rejects.toThrow();
    expect(fetcher.problem).toEqual({ kind: "needGp" });
    expect(requested).toHaveLength(1);
  });

  it("원본을 거절당하면 리샘플로 넘어가지 않고 멈춘다", async () => {
    const { fetcher, requested } = setup({
      mode: "always",
      redirect: async () => ({ kind: "denied", body: "" }),
    });

    await expect(fetcher.fetch("ehentai-page:1")).rejects.toThrow();
    expect(fetcher.problem).toEqual({ kind: "originalDenied" });
    expect(requested).toEqual([]);
  });

  it("원본 요청이 실패하면 리샘플 대신 그 장을 실패로 돌려 다시 받게 한다", async () => {
    const { fetcher, requested } = setup({
      mode: "always",
      respond: () => new Response("", { status: 500 }),
    });

    const response = await fetcher.fetch("ehentai-page:1");

    expect(response.ok).toBe(false);
    expect(fetcher.problem).toBeNull();
    expect(requested).toEqual(["https://o.hath.network:10030/h/1/1/k/1.png"]);
  });
});
