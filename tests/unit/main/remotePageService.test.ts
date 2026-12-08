import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRemotePageService,
  parseRemotePagePath,
  remotePageFileName,
} from "../../../src/main/services/hitomi/remotePageService.js";

interface FakeFile {
  hash: string;
  width: number;
  height: number;
}

const FILES: FakeFile[] = [
  { hash: "aaa", width: 1000, height: 1500 },
  { hash: "bbb", width: 800, height: 4000 },
];

const imageResponse = (bytes: number[]) =>
  new Response(new Uint8Array(bytes), { status: 200 });

describe("createRemotePageService", () => {
  let cacheDir: string;
  let retrieveGallery: ReturnType<
    typeof vi.fn<(galleryId: number) => Promise<{ files: FakeFile[] }>>
  >;
  let resolveUrl: ReturnType<typeof vi.fn<(file: FakeFile) => Promise<string>>>;
  let fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;

  const build = () =>
    createRemotePageService<FakeFile>({
      cacheDir: () => cacheDir,
      retrieveGallery,
      resolveUrl,
      fetchImpl,
    });

  beforeEach(async () => {
    cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "remote-pages-"));
    retrieveGallery = vi.fn(async () => ({ files: FILES }));
    resolveUrl = vi.fn(async (file) => `https://w1.example/${file.hash}.webp`);
    fetchImpl = vi.fn<typeof fetch>(async () => imageResponse([1, 2, 3]));
  });

  afterEach(async () => {
    await fs.rm(cacheDir, { recursive: true, force: true });
  });

  it("받은 페이지를 임시 폴더에 두고 다음 요청은 원본 서버로 가지 않는다", async () => {
    const service = build();

    const first = await service.servePage(77, 0);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/webp");
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    await expect(
      fs.readFile(path.join(cacheDir, remotePageFileName(77, "aaa"))),
    ).resolves.toEqual(Buffer.from([1, 2, 3]));

    const second = await service.servePage(77, 0);
    expect(second.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(retrieveGallery).toHaveBeenCalledTimes(1);
  });

  it("요청에 갤러리 리더 주소를 Referer로 붙인다", async () => {
    await build().servePage(77, 1);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://w1.example/bbb.webp");
    expect((init?.headers as Record<string, string>).Referer).toBe(
      "https://hitomi.la/reader/77.html",
    );
  });

  it("같은 페이지를 동시에 요청해도 한 번만 받는다", async () => {
    const service = build();

    const responses = await Promise.all([
      service.servePage(77, 0),
      service.servePage(77, 0),
      service.servePage(77, 0),
    ]);

    expect(responses.map((response) => response.status)).toEqual([
      200, 200, 200,
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("주소가 그새 바뀌었으면 새 주소로 한 번 더 받는다", async () => {
    resolveUrl
      .mockResolvedValueOnce("https://old.example/aaa.webp")
      .mockResolvedValueOnce("https://new.example/aaa.webp");
    fetchImpl
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(imageResponse([7]));

    const response = await build().servePage(77, 0);

    expect(response.status).toBe(200);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "https://old.example/aaa.webp",
      "https://new.example/aaa.webp",
    ]);
  });

  it("주소가 그대로인데 실패하면 502로 돌려보내고 파일을 남기지 않는다", async () => {
    fetchImpl.mockResolvedValue(new Response(null, { status: 403 }));
    const onError = vi.fn();
    const service = createRemotePageService<FakeFile>({
      cacheDir: () => cacheDir,
      retrieveGallery,
      resolveUrl,
      fetchImpl,
      onError,
    });

    const response = await service.servePage(77, 0);

    expect(response.status).toBe(502);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(await fs.readdir(cacheDir)).toEqual([]);
  });

  it("원본 서버가 바쁘다고 답하면 조금 쉬었다 같은 주소로 다시 받는다", async () => {
    fetchImpl
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(imageResponse([4]));
    const service = createRemotePageService<FakeFile>({
      cacheDir: () => cacheDir,
      retrieveGallery,
      resolveUrl,
      fetchImpl,
      busyDelay: 0,
    });

    const response = await service.servePage(77, 0);

    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(resolveUrl).toHaveBeenCalledTimes(1);
  });

  it("바쁘다는 답이 계속되면 정해진 횟수만 다시 보내고 502", async () => {
    fetchImpl.mockResolvedValue(new Response(null, { status: 503 }));
    const service = createRemotePageService<FakeFile>({
      cacheDir: () => cacheDir,
      retrieveGallery,
      resolveUrl,
      fetchImpl,
      busyRetries: 2,
      busyDelay: 0,
    });

    expect((await service.servePage(77, 0)).status).toBe(502);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("실패한 페이지는 다음 요청에서 다시 받는다", async () => {
    fetchImpl
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(imageResponse([5]));
    const service = build();

    expect((await service.servePage(77, 0)).status).toBe(502);
    expect((await service.servePage(77, 0)).status).toBe(200);
  });

  it("갤러리에 없는 페이지 번호는 404", async () => {
    const response = await build().servePage(77, 2);

    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("숫자가 아니거나 음수인 값은 조회 없이 400", async () => {
    const service = build();

    expect((await service.servePage(Number.NaN, 0)).status).toBe(400);
    expect((await service.servePage(77, -1)).status).toBe(400);
    expect((await service.servePage(0, 0)).status).toBe(400);
    expect(retrieveGallery).not.toHaveBeenCalled();
  });

  it("갤러리 조회 실패는 기억하지 않는다", async () => {
    retrieveGallery
      .mockRejectedValueOnce(new Error("404"))
      .mockResolvedValueOnce({ files: FILES });
    const service = build();

    expect((await service.servePage(77, 0)).status).toBe(502);
    expect((await service.servePage(77, 0)).status).toBe(200);
    expect(retrieveGallery).toHaveBeenCalledTimes(2);
  });

  it("동시 요청 수를 넘겨서 원본 서버를 두드리지 않는다", async () => {
    const files = Array.from({ length: 10 }, (_, index) => ({
      hash: `h${index}`,
      width: 1,
      height: 1,
    }));
    retrieveGallery.mockResolvedValue({ files });

    let active = 0;
    let peak = 0;
    fetchImpl.mockImplementation(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return imageResponse([1]);
    });
    const service = createRemotePageService<FakeFile>({
      cacheDir: () => cacheDir,
      retrieveGallery,
      resolveUrl,
      fetchImpl,
      concurrency: 3,
    });

    await Promise.all(files.map((_, index) => service.servePage(77, index)));

    expect(peak).toBe(3);
  });

  it("페이지별 가로세로를 순서대로 돌려준다", async () => {
    await expect(build().getPageSizes(77)).resolves.toEqual([
      { width: 1000, height: 1500 },
      { width: 800, height: 4000 },
    ]);
  });
});

describe("parseRemotePagePath", () => {
  it("갤러리 id와 페이지 번호를 읽는다", () => {
    expect(parseRemotePagePath("/123456/7")).toEqual({
      galleryId: 123456,
      pageIndex: 7,
    });
  });

  it("모양이 다르면 null", () => {
    expect(parseRemotePagePath("/123456")).toBeNull();
    expect(parseRemotePagePath("/abc/1")).toBeNull();
    expect(parseRemotePagePath("/1/2/3")).toBeNull();
    expect(parseRemotePagePath("/1/-2")).toBeNull();
  });
});
