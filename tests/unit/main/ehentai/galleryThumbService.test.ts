import { describe, expect, it, vi } from "vitest";
import {
  createEhGalleryThumbService,
  type ThumbRect,
} from "../../../../src/main/services/ehentai/galleryThumbService.js";

const PER_PAGE = 20;

/** 장 수가 pageCount인 갤러리의 p번째 갤러리 페이지. 한 페이지에 20칸, 스프라이트 하나 */
const galleryHtml = (pageCount: number, p: number) => {
  const first = p * PER_PAGE + 1;
  const last = Math.min(pageCount, first + PER_PAGE - 1);
  const cells = [];
  for (let page = first; page <= last; page++) {
    const left = (page - first) * 100;
    cells.push(
      `<a href="https://exhentai.org/s/0123456789/7-${page}"><div title="Page ${page}: ${page}.jpg" style="width:100px;height:142px;background:transparent url(https://h.hath.network/sprite-${p}.webp) -${left}px 0 no-repeat"></div></a>`,
    );
  }
  return `<table><tr><td class="gdt1">Length:</td><td class="gdt2">${pageCount} pages</td></tr></table><div id="gdt">${cells.join("")}</div>`;
};

const imageResponse = () =>
  new Response(Buffer.from("sprite"), {
    headers: { "content-type": "image/webp" },
  });

const setup = ({
  pageCount = 45,
  token = "0123456789" as string | null,
  waiting = false,
  fetchImage = vi.fn(async (_url: string) => imageResponse()),
} = {}) => {
  const fetchGalleryHtml = vi.fn(
    async (_gid: number, _token: string, p: number) =>
      galleryHtml(pageCount, p),
  );
  const crop = vi.fn(async (_sprite: Buffer, rect: ThumbRect) =>
    Buffer.from(JSON.stringify(rect)),
  );
  const onStop = vi.fn();
  const service = createEhGalleryThumbService({
    getToken: () => token,
    fetchGalleryHtml,
    fetchImage,
    crop,
    isWaiting: () => waiting,
    onStop,
  });
  return { service, fetchGalleryHtml, fetchImage, crop, onStop };
};

describe("createEhGalleryThumbService", () => {
  it("페이지가 실린 갤러리 페이지의 스프라이트에서 그 칸을 잘라 준다", async () => {
    const { service, fetchGalleryHtml, fetchImage, crop } = setup();

    const res = await service.serveThumb(7, 22);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    // 첫 페이지로 칸 수를 알고, 23번째 장은 두 번째 갤러리 페이지에 있다
    expect(fetchGalleryHtml.mock.calls.map((call) => call[2])).toEqual([0, 1]);
    expect(fetchImage).toHaveBeenCalledWith(
      "https://h.hath.network/sprite-1.webp",
    );
    expect(crop.mock.calls[0][1]).toMatchObject({
      left: 200,
      top: 0,
      width: 100,
      height: 142,
    });
  });

  it("같은 갤러리 페이지와 스프라이트는 다시 받지 않는다", async () => {
    const { service, fetchGalleryHtml, fetchImage } = setup();

    await Promise.all(
      Array.from({ length: 20 }, (_, index) => service.serveThumb(7, index)),
    );

    expect(fetchGalleryHtml).toHaveBeenCalledTimes(1);
    expect(fetchImage).toHaveBeenCalledTimes(1);
  });

  it("장 수를 넘는 번호는 404", async () => {
    const { service } = setup({ pageCount: 45 });
    expect((await service.serveThumb(7, 45)).status).toBe(404);
  });

  it("토큰을 모르는 갤러리는 404", async () => {
    const { service, fetchGalleryHtml } = setup({ token: null });
    expect((await service.serveThumb(7, 0)).status).toBe(404);
    expect(fetchGalleryHtml).not.toHaveBeenCalled();
  });

  it("EX 쉬는 중에는 요청하지 않고 503", async () => {
    const { service, fetchGalleryHtml } = setup({ waiting: true });
    expect((await service.serveThumb(7, 0)).status).toBe(503);
    expect(fetchGalleryHtml).not.toHaveBeenCalled();
  });

  it("한도 이미지가 오면 쉬는 중으로 알리고 503", async () => {
    const { service, onStop } = setup({
      fetchImage: vi.fn(async () => {
        const res = imageResponse();
        Object.defineProperty(res, "url", {
          value: "https://ehgt.org/g/509.gif",
        });
        return res;
      }),
    });

    expect((await service.serveThumb(7, 0)).status).toBe(503);
    expect(onStop).toHaveBeenCalledWith({ kind: "limit" });
  });

  it("실패한 스프라이트는 기억하지 않아 다음 요청이 다시 받는다", async () => {
    const fetchImage = vi
      .fn<(url: string) => Promise<Response>>()
      .mockResolvedValueOnce(new Response("", { status: 500 }))
      .mockResolvedValue(imageResponse());
    const { service } = setup({ fetchImage });

    expect((await service.serveThumb(7, 0)).status).toBe(502);
    expect((await service.serveThumb(7, 0)).status).toBe(200);
    expect(fetchImage).toHaveBeenCalledTimes(2);
  });
});
