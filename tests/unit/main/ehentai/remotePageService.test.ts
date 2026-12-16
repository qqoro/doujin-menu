import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EhError } from "../../../../src/main/services/ehentai/errors.js";
import type { EhPageResolver } from "../../../../src/main/services/ehentai/pages.js";
import type { EhPageImage } from "../../../../src/main/services/ehentai/parse.js";
import {
  createEhRemotePageService,
  ehRemotePageFileName,
  sniffImageType,
} from "../../../../src/main/services/ehentai/remotePageService.js";

const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];

const image = (page: number): EhPageImage => ({
  imageUrl: `https://a.hath.network/om/${page}.webp`,
  nlKey: `nl-${page}`,
  nextImgKey: null,
  originalUrl: null,
});

const fakeResolver = (pageCount: number) => ({
  pageCount,
  resolve: vi.fn(async (page: number) => image(page)),
  reload: vi.fn(async (page: number) => ({
    ...image(page),
    imageUrl: `https://b.hath.network/om/${page}.webp`,
  })),
  invalidate: vi.fn(),
});

describe("createEhRemotePageService", () => {
  let cacheDir: string;
  let resolver: ReturnType<typeof fakeResolver>;
  let openGallery: ReturnType<
    typeof vi.fn<(gid: number, token: string) => Promise<EhPageResolver>>
  >;
  let fetchImage: ReturnType<typeof vi.fn<(url: string) => Promise<Response>>>;
  let waiting: boolean;
  let tokens: Map<number, string>;
  const onStop = vi.fn();

  const build = (now?: () => number) =>
    createEhRemotePageService({
      cacheDir: () => cacheDir,
      getToken: (gid) => tokens.get(gid) ?? null,
      openGallery,
      fetchImage,
      isWaiting: () => waiting,
      onStop,
      now,
    });

  beforeEach(async () => {
    cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "eh-remote-pages-"));
    resolver = fakeResolver(3);
    openGallery = vi.fn(async () => resolver);
    fetchImage = vi.fn(async () => new Response(new Uint8Array(WEBP)));
    waiting = false;
    tokens = new Map([[100, "0123456789"]]);
    onStop.mockReset();
  });

  afterEach(async () => {
    await fs.rm(cacheDir, { recursive: true, force: true });
  });

  it("0부터 센 페이지를 1부터 세는 장으로 풀어 받고, 다음 요청은 캐시에서 준다", async () => {
    const service = build();

    const first = await service.servePage(100, 0);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/webp");
    expect(resolver.resolve).toHaveBeenCalledWith(1);
    expect(openGallery).toHaveBeenCalledWith(100, "0123456789");
    await expect(
      fs.access(path.join(cacheDir, ehRemotePageFileName(100, 0))),
    ).resolves.toBeUndefined();

    const second = await service.servePage(100, 0);
    expect(second.status).toBe(200);
    expect(fetchImage).toHaveBeenCalledTimes(1);
  });

  it("해석기는 갤러리마다 한 번만 만들고 시간이 지나면 다시 만든다", async () => {
    let clock = 0;
    const service = build(() => clock);

    await service.servePage(100, 0);
    await service.servePage(100, 1);
    expect(openGallery).toHaveBeenCalledTimes(1);

    clock = 31 * 60 * 1000;
    await service.servePage(100, 2);
    expect(openGallery).toHaveBeenCalledTimes(2);
  });

  it("토큰을 모르는 갤러리는 404, 없는 장도 404", async () => {
    const service = build();
    expect((await service.servePage(200, 0)).status).toBe(404);
    expect((await service.servePage(100, 3)).status).toBe(404);
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("쉬는 중이면 네트워크를 타지 않고 바로 실패하지만 받아 둔 장은 보여 준다", async () => {
    const service = build();
    await service.servePage(100, 0);
    waiting = true;

    expect((await service.servePage(100, 0)).status).toBe(200);
    expect((await service.servePage(100, 1)).status).toBe(503);
    expect(openGallery).toHaveBeenCalledTimes(1);
    expect(fetchImage).toHaveBeenCalledTimes(1);
  });

  it("한도 이미지(509)가 오면 쉬는 중으로 넘기고 실패한다", async () => {
    resolver.resolve.mockResolvedValueOnce({
      ...image(1),
      imageUrl: "https://exhentai.org/img/509.gif",
    });
    const service = build();

    const response = await service.servePage(100, 0);
    expect(response.status).toBe(503);
    expect(onStop).toHaveBeenCalledWith({ kind: "limit" });
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("장 주소를 풀다 차단을 만나면 차단 기간과 함께 넘긴다", async () => {
    resolver.resolve.mockRejectedValueOnce(
      new EhError({ kind: "banned", durationMs: 60_000 }),
    );
    const service = build();

    expect((await service.servePage(100, 0)).status).toBe(503);
    expect(onStop).toHaveBeenCalledWith({ kind: "banned", durationMs: 60_000 });
  });

  it("이미지 대신 한도 안내 HTML이 오면 쉬는 중으로 넘긴다", async () => {
    fetchImage.mockResolvedValueOnce(
      new Response("You have exceeded your image viewing limits", {
        headers: { "content-type": "text/html" },
      }),
    );
    const service = build();

    expect((await service.servePage(100, 0)).status).toBe(503);
    expect(onStop).toHaveBeenCalledWith({ kind: "limit" });
  });

  it("실패한 장은 다음 요청에서 nl로 다른 서버를 받는다", async () => {
    fetchImage.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const service = build();

    expect((await service.servePage(100, 0)).status).toBe(502);
    expect(onStop).not.toHaveBeenCalled();

    expect((await service.servePage(100, 0)).status).toBe(200);
    expect(resolver.reload).toHaveBeenCalledWith(1);
    expect(fetchImage).toHaveBeenLastCalledWith(
      "https://b.hath.network/om/1.webp",
    );
  });

  it("동시에 받는 장은 두 개까지다", async () => {
    let active = 0;
    let peak = 0;
    fetchImage.mockImplementation(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
      return new Response(new Uint8Array(WEBP));
    });
    const service = build();

    await Promise.all([0, 1, 2].map((page) => service.servePage(100, page)));
    expect(peak).toBe(2);
  });

  it("잘못된 주소는 400", async () => {
    const service = build();
    expect((await service.servePage(0, 0)).status).toBe(400);
    expect((await service.servePage(100, -1)).status).toBe(400);
  });
});

describe("sniffImageType", () => {
  it("내용으로 이미지 형식을 읽는다", () => {
    expect(sniffImageType(new Uint8Array(WEBP))).toBe("image/webp");
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe(
      "image/png",
    );
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(
      "image/jpeg",
    );
    expect(sniffImageType(new Uint8Array([0x47, 0x49, 0x46, 0x38]))).toBe(
      "image/gif",
    );
  });
});
