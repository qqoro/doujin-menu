import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeGallery {
  id: number;
  title: { display: string };
  files: unknown[];
}

const list = vi.fn();
const retrieve = vi.fn();
vi.mock("../../../../src/main/services/hitomi/client.js", () => ({
  hitomi: {
    galleries: {
      list: (options: unknown) => list(options),
      retrieve: (id: number) => retrieve(id),
    },
    // 실제 파서 대신 표현식을 그대로 넘겨 어떤 태그로 물었는지 본다
    tags: { parse: (expression: string) => expression },
  },
}));

vi.mock("../../../../src/main/services/hitomi/gallery.js", () => ({
  resolveThumbnailUrl: async (gallery: FakeGallery) =>
    `https://thumb.test/${gallery.id}`,
}));

// 썸네일 본문에 해시를 글자로 실어 보내고 그대로 읽는다
vi.mock(
  "../../../../src/main/services/duplicateDetection/computeCoverHash.js",
  () => ({ computeCoverHash: async (buffer: Buffer) => buffer.toString() }),
);

import { createGalleryFinder } from "../../../../src/main/services/infoLookup/galleryFinder.js";

const SAME = "0000000000000000";
const OTHER = "ffffffffffffffff";

const gallery = (id: number, title: string, pages: number): FakeGallery => ({
  id,
  title: { display: title },
  files: Array.from({ length: pages }),
});

let byCreator: Record<string, FakeGallery[]>;
let thumbnails: Record<number, string>;
const fetchMock = vi.fn(async (url: string) => {
  const id = Number(url.split("/").pop());
  return new Response(thumbnails[id] ?? OTHER);
});

const BOOK = { name: "foo-Natsu no Hon", pageCount: 28, coverHash: SAME };

beforeEach(() => {
  byCreator = {};
  thumbnails = {};
  list.mockReset().mockImplementation(async ({ tags }: { tags: string }) => {
    const found = byCreator[tags];
    if (!found) throw new Error("URL must not respond with 404");
    return found.map(({ id }) => ({ id }));
  });
  retrieve.mockReset().mockImplementation(async (id: number) => {
    const found = Object.values(byCreator)
      .flat()
      .find((item) => item.id === id);
    if (!found) throw new Error("URL must not respond with 404");
    return found;
  });
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

describe("작가·제목·표지로 갤러리 찾기", () => {
  it("작가의 해당 언어 목록에서 제목과 표지가 맞는 갤러리를 돌려준다", async () => {
    byCreator["artist:foo language:korean"] = [
      gallery(1, "Natsu no Hon | 여름의 책", 28),
      gallery(2, "Fuyu no Hon", 28),
    ];
    thumbnails[1] = SAME;

    const found = await createGalleryFinder("korean").find(BOOK);

    expect(found.matched?.id).toBe(1);
  });

  it("제목이 맞는 후보의 썸네일만 받는다", async () => {
    byCreator["artist:foo language:korean"] = [
      gallery(1, "Natsu no Hon", 28),
      gallery(2, "Fuyu no Hon", 28),
      gallery(3, "Aki no Hon", 28),
    ];
    thumbnails[1] = SAME;

    await createGalleryFinder("korean").find(BOOK);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://thumb.test/1",
    ]);
  });

  it("작가 태그가 없으면 그룹으로 찾는다", async () => {
    byCreator["group:foo language:korean"] = [gallery(1, "Natsu no Hon", 28)];
    thumbnails[1] = SAME;

    const found = await createGalleryFinder("korean").find(BOOK);

    expect(found.matched?.id).toBe(1);
  });

  it("제목이 맞아도 표지가 다르면 돌려주지 않는다", async () => {
    byCreator["artist:foo language:korean"] = [gallery(1, "Natsu no Hon", 28)];
    thumbnails[1] = OTHER;

    const found = await createGalleryFinder("korean").find(BOOK);

    expect(found.matched).toBeNull();
    expect(found.candidates).toMatchObject([
      {
        gallery: { id: 1 },
        thumbnailUrl: "https://thumb.test/1",
        sameCover: false,
      },
    ]);
  });

  it("표지가 맞는 후보가 여럿이라 못 고르면 전부 후보로 돌려준다", async () => {
    byCreator["artist:foo language:korean"] = [
      gallery(1, "Natsu no Hon", 30),
      gallery(2, "Natsu no Hon", 31),
      gallery(3, "Fuyu no Hon", 28),
    ];
    thumbnails[1] = SAME;
    thumbnails[2] = SAME;

    const found = await createGalleryFinder("korean").find(BOOK);

    expect(found.matched).toBeNull();
    expect(found.candidates.map((c) => [c.gallery.id, c.sameCover])).toEqual([
      [1, true],
      [2, true],
    ]);
  });

  it("작가를 찾지 못하면 후보도 없다", async () => {
    expect(await createGalleryFinder("korean").find(BOOK)).toEqual({
      matched: null,
      candidates: [],
    });
  });

  it("태그 이름으로 쓸 수 없는 작가는 요청 없이 넘어간다", async () => {
    const found = await createGalleryFinder("korean").find({
      ...BOOK,
      name: "작가-Natsu no Hon",
    });

    expect(found.matched).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });

  it("표지 해시가 없는 책은 요청 없이 null", async () => {
    const found = await createGalleryFinder("korean").find({
      ...BOOK,
      coverHash: null,
    });

    expect(found.matched).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });

  it("같은 작가의 두 번째 책은 목록과 갤러리를 다시 받지 않는다", async () => {
    byCreator["artist:foo language:korean"] = [
      gallery(1, "Natsu no Hon", 28),
      gallery(2, "Fuyu no Hon", 30),
    ];
    thumbnails[1] = SAME;
    thumbnails[2] = SAME;
    const finder = createGalleryFinder("korean");

    await finder.find(BOOK);
    const second = await finder.find({ ...BOOK, name: "foo-Fuyu no Hon" });

    expect(second.matched?.id).toBe(2);
    expect(list).toHaveBeenCalledTimes(1);
    expect(retrieve).toHaveBeenCalledTimes(2);
  });

  it("목록에는 있지만 지워진 갤러리는 빼고 찾는다", async () => {
    byCreator["artist:foo language:korean"] = [gallery(1, "Natsu no Hon", 28)];
    thumbnails[1] = SAME;
    list.mockResolvedValueOnce([{ id: 1 }, { id: 99 }]);

    const found = await createGalleryFinder("korean").find(BOOK);

    expect(found.matched?.id).toBe(1);
  });

  it("제목이 안 맞아도 표지가 같으면 확정하지 않고 후보로 올린다", async () => {
    byCreator["artist:foo language:korean"] = [
      gallery(1, "Aki no Hon", 28),
      gallery(2, "Fuyu no Hon", 28),
    ];
    thumbnails[1] = SAME;

    const found = await createGalleryFinder("korean").find(BOOK);

    expect(found.matched).toBeNull();
    expect(found.candidates).toMatchObject([
      { gallery: { id: 1 }, sameCover: true },
    ]);
  });

  it("작가가 여럿이면 앞 작가에서 못 찾았을 때 다음 작가로 찾는다", async () => {
    byCreator["artist:foo language:korean"] = [gallery(1, "Aki no Hon", 30)];
    byCreator["artist:bar language:korean"] = [gallery(2, "Natsu no Hon", 28)];
    thumbnails[2] = SAME;

    const found = await createGalleryFinder("korean").find({
      ...BOOK,
      name: "foo, bar-Natsu no Hon",
    });

    expect(found.matched?.id).toBe(2);
  });

  it("읽다가 죽는 갤러리는 빼고 나머지로 찾는다", async () => {
    byCreator["artist:foo language:korean"] = [gallery(1, "Natsu no Hon", 28)];
    thumbnails[1] = SAME;
    list.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
    const original = retrieve.getMockImplementation()!;
    retrieve.mockImplementation(async (id: number) => {
      if (id === 2) {
        throw new TypeError(
          "Cannot read properties of null (reading 'length')",
        );
      }
      return original(id);
    });

    const found = await createGalleryFinder("korean").find(BOOK);

    expect(found.matched?.id).toBe(1);
  });

  it("404가 아닌 실패는 던지고, 다음 시도에서 다시 요청한다", async () => {
    byCreator["artist:foo language:korean"] = [gallery(1, "Natsu no Hon", 28)];
    thumbnails[1] = SAME;
    list.mockRejectedValueOnce(new Error("socket hang up"));
    const finder = createGalleryFinder("korean");

    await expect(finder.find(BOOK)).rejects.toThrow("socket hang up");
    expect((await finder.find(BOOK)).matched?.id).toBe(1);
  });
});
