import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { EhError } from "../../../../src/main/services/ehentai/errors.js";
import { createEhPageResolver } from "../../../../src/main/services/ehentai/pages.js";

const fixture = (name: string) =>
  readFileSync(
    path.join(import.meta.dirname, "../../../fixtures/ehentai", name),
    "utf8",
  );

const sPage = fixture("s-page.html");
const showpage = JSON.parse(fixture("showpage.json"));

const GALLERY = {
  firstPageUrl: "https://exhentai.org/s/54f151761f/4405626-1",
  pageCount: 15,
  apiUrl: "https://s.exhentai.org/api.php",
};

/** n장 응답. 다음 장 imgkey를 장 번호로 만든다 */
const showpageFor = (page: number) => ({
  ...showpage,
  i3: `<a onclick="return load_image(${page + 1}, '${String(page + 1).padStart(10, "a")}')"><img id="img" src="https://h.hath.network/${page}.webp" onerror="this.onerror=null; nl('nl-${page}')" /></a>`,
});

const setup = () => {
  const getHtml = vi.fn(async (url: string) => {
    if (url.includes("?nl=")) {
      return sPage.replace(
        /<img id="img" src="[^"]+"/,
        `<img id="img" src="https://other.hath.network/reloaded.webp"`,
      );
    }
    return sPage;
  });
  const postJson = vi.fn(async (_url: string, body: unknown) =>
    showpageFor((body as { page: number }).page),
  );
  const resolver = createEhPageResolver({
    gid: 4405626,
    gallery: GALLERY,
    deps: { getHtml, postJson },
  });
  return { resolver, getHtml, postJson };
};

describe("createEhPageResolver", () => {
  it("1장은 /s/ 페이지에서, 2장은 showkey로 showpage를 불러 푼다", async () => {
    const { resolver, getHtml, postJson } = setup();

    const first = await resolver.resolve(1);
    expect(first.nextImgKey).toBe("77ba757cd1");
    expect(getHtml).toHaveBeenCalledWith(
      "https://exhentai.org/s/54f151761f/4405626-1",
    );

    const second = await resolver.resolve(2);
    expect(second.imageUrl).toBe("https://h.hath.network/2.webp");
    expect(postJson).toHaveBeenCalledWith("https://s.exhentai.org/api.php", {
      method: "showpage",
      gid: 4405626,
      page: 2,
      imgkey: "77ba757cd1",
      showkey: "htpog8aap8f",
    });
  });

  it("중간 장을 먼저 찾으면 앞 장을 차례로 풀어 imgkey를 얻는다", async () => {
    const { resolver, postJson } = setup();

    await resolver.resolve(4);

    expect(postJson.mock.calls.map(([, body]) => body)).toMatchObject([
      { page: 2, imgkey: "77ba757cd1" },
      { page: 3, imgkey: "aaaaaaaaa3" },
      { page: 4, imgkey: "aaaaaaaaa4" },
    ]);
  });

  it("푼 장은 다시 요청하지 않는다", async () => {
    const { resolver, postJson } = setup();
    await resolver.resolve(2);
    await resolver.resolve(2);
    expect(postJson).toHaveBeenCalledTimes(1);
  });

  it("showpage가 실패하면 그 장의 /s/ 페이지로 다시 푼다", async () => {
    const { resolver, getHtml, postJson } = setup();
    postJson.mockRejectedValueOnce(new Error("broken"));

    await resolver.resolve(1);
    await resolver.resolve(2);

    expect(getHtml).toHaveBeenLastCalledWith(
      "https://exhentai.org/s/77ba757cd1/4405626-2",
    );
  });

  it("한도·차단 같은 EX 오류는 /s/로 우회하지 않고 그대로 던진다", async () => {
    const { resolver, getHtml, postJson } = setup();
    await resolver.resolve(1);
    postJson.mockRejectedValueOnce(new EhError({ kind: "limit" }));

    await expect(resolver.resolve(2)).rejects.toBeInstanceOf(EhError);
    expect(getHtml).toHaveBeenCalledTimes(1);
  });

  it("reload는 그 장의 nl 값을 붙여 /s/ 페이지를 다시 읽는다", async () => {
    const { resolver, getHtml } = setup();
    await resolver.resolve(1);

    const reloaded = await resolver.reload(1);

    expect(getHtml).toHaveBeenLastCalledWith(
      "https://exhentai.org/s/54f151761f/4405626-1?nl=L1R-499263",
    );
    expect(reloaded.imageUrl).toBe("https://other.hath.network/reloaded.webp");
  });

  it("invalidate 뒤에는 새로 푼다", async () => {
    const { resolver, postJson } = setup();
    await resolver.resolve(2);
    resolver.invalidate(2);
    await resolver.resolve(2);
    expect(postJson).toHaveBeenCalledTimes(2);
  });

  it("범위 밖 장은 거절한다", async () => {
    const { resolver } = setup();
    await expect(resolver.resolve(0)).rejects.toThrow();
    await expect(resolver.resolve(16)).rejects.toThrow();
  });

  it("동시에 불러도 같은 장을 두 번 풀지 않는다", async () => {
    const { resolver, postJson } = setup();
    await Promise.all([resolver.resolve(3), resolver.resolve(2)]);
    expect(
      postJson.mock.calls.map(([, body]) => (body as { page: number }).page),
    ).toEqual([2, 3]);
  });
});
