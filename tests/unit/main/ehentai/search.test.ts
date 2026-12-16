import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import type { GalleryDto } from "../../../../src/types/ipc.js";
import { parseGdataResponse } from "../../../../src/main/services/ehentai/gdata.js";
import {
  applyLanguage,
  buildEhSearchUrl,
  createCachedLookup,
  filterBlacklisted,
  searchUnified,
  type UnifiedSearchDeps,
} from "../../../../src/main/services/ehentai/search.js";

const fixture = (name: string) =>
  readFileSync(
    path.join(import.meta.dirname, "../../../fixtures/ehentai", name),
    "utf8",
  );

const searchHtml = fixture("search-page.html");
const gdataEntries = parseGdataResponse(JSON.parse(fixture("gdata.json")));

const hitomiDto = (
  id: number,
  extra: Partial<GalleryDto> = {},
): GalleryDto => ({
  id,
  title: { display: `hitomi ${id}` },
  type: "imageset",
  languageName: { english: "korean", local: "한국어" },
  artists: [],
  groups: [],
  series: [],
  characters: [],
  tags: [],
  pageCount: 10,
  releaseDate: new Date(0),
  thumbnailUrl: "https://tn.example/x.webp",
  translations: [],
  relatedIds: [],
  ...extra,
});

const setup = (overrides: Partial<UnifiedSearchDeps> = {}) => {
  const deps = {
    getHtml: vi.fn(async () => searchHtml),
    // 4406752만 히토미에 없다
    lookupHitomi: vi.fn(async (gid: number) =>
      gid === 4406720 ? hitomiDto(gid) : null,
    ),
    fetchGdata: vi.fn(async (list: { gid: number }[]) =>
      gdataEntries.filter((entry) =>
        list.some((item) => item.gid === entry.gid),
      ),
    ),
    rememberToken: vi.fn(),
    blacklist: [] as string[],
    ...overrides,
  };
  return deps;
};

describe("applyLanguage", () => {
  it.each([
    ["all", "artist:a", "artist:a"],
    ["korean", "", "language:korean"],
    ["korean", " artist:a ", "language:korean artist:a"],
    ["korean", "language:english x", "language:english x"],
    ["korean", "-language:english", "language:korean -language:english"],
  ])("%s + %s", (language, query, expected) => {
    expect(applyLanguage(language, query)).toBe(expected);
  });
});

describe("buildEhSearchUrl", () => {
  it("검색어를 인코딩하고 분류·커서를 붙인다", () => {
    expect(
      buildEhSearchUrl({
        fSearch: 'language:"korean"$',
        fCats: 1021,
        cursor: "4405376",
      }),
    ).toBe(
      "https://exhentai.org/?f_search=language%3A%22korean%22%24&f_cats=1021&next=4405376",
    );
  });

  it("커서가 없으면 날짜 이동을 쓰고, 있으면 날짜 이동은 무시한다", () => {
    expect(
      buildEhSearchUrl({ fSearch: "", fCats: 0, seek: "2025-01-01" }),
    ).toBe("https://exhentai.org/?f_search=&seek=2025-01-01");
    expect(
      buildEhSearchUrl({ fSearch: "", fCats: 0, cursor: "9", seek: "2025" }),
    ).toBe("https://exhentai.org/?f_search=&next=9");
  });
});

describe("filterBlacklisted", () => {
  const items = [
    hitomiDto(1, { tags: [{ type: "female", name: "sole female" }] }),
    hitomiDto(2, { artists: ["foo bar"] }),
    hitomiDto(3, { tags: [{ type: "tag", name: "netorare" }] }),
    hitomiDto(4),
  ];

  it("차단 태그가 붙은 작품을 뺀다", () => {
    expect(
      filterBlacklisted(
        items,
        ["female:sole_female", "artist:foo_bar", "tag:netorare"],
        "",
      ).map((item) => item.id),
    ).toEqual([4]);
  });

  it("검색어에 직접 쓴 태그는 차단보다 우선한다", () => {
    expect(
      filterBlacklisted(
        items,
        ["female:sole_female"],
        "female:sole_female",
      ).map((item) => item.id),
    ).toEqual([1, 2, 3, 4]);
  });
});

describe("searchUnified", () => {
  it("EX 순서를 지키며 히토미에 있으면 히토미 카드, 없으면 EX 카드로 만든다", async () => {
    const deps = setup();

    const page = await searchUnified({ query: "", language: "korean" }, deps);

    expect(deps.getHtml).toHaveBeenCalledWith(
      "https://exhentai.org/?f_search=language%3A%22korean%22%24",
    );
    expect(page.nextCursor).toBe("4405376");
    expect(page.totalText).toBe("Found 110,794 results.");
    expect(
      page.items.map((item) => [item.id, item.source, item.ehToken]),
    ).toEqual([
      [4406752, "ehentai", "50f647a61c"],
      [4406720, "hitomi", "765852d380"],
    ]);
    // 히토미에 없는 것만 gdata로 묻는다
    expect(deps.fetchGdata).toHaveBeenCalledWith([
      { gid: 4406752, token: "50f647a61c" },
    ]);
    expect(deps.rememberToken).toHaveBeenCalledWith(4406720, "765852d380");
  });

  it("모두 히토미에 있으면 gdata를 부르지 않는다", async () => {
    const deps = setup({ lookupHitomi: vi.fn(async (gid) => hitomiDto(gid)) });
    await searchUnified({ query: "", language: "all" }, deps);
    expect(deps.fetchGdata).not.toHaveBeenCalled();
  });

  it("EX에 없는 분류면 요청 전에 거절한다", async () => {
    const deps = setup();
    await expect(
      searchUnified({ query: "type:anime", language: "all" }, deps),
    ).rejects.toThrow("통합 모드에서 지원하지 않는 분류입니다: anime");
    expect(deps.getHtml).not.toHaveBeenCalled();
  });

  it("차단 태그를 거른다", async () => {
    const deps = setup({ blacklist: ["character:rio_tsukatsuki"] });
    const page = await searchUnified({ query: "", language: "all" }, deps);
    expect(page.items.map((item) => item.id)).toEqual([4406720]);
  });
});

describe("createCachedLookup", () => {
  it("유효 기간 안에는 다시 묻지 않는다", async () => {
    let now = 0;
    const lookup = vi.fn(async (id: number) => id * 2);
    const cached = createCachedLookup(lookup, {
      ttlMs: 100,
      max: 10,
      now: () => now,
    });

    await cached(1);
    await cached(1);
    expect(lookup).toHaveBeenCalledTimes(1);

    now = 100;
    await cached(1);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("상한을 넘으면 가장 오래된 것부터 버린다", async () => {
    const lookup = vi.fn(async (id: number) => id);
    const cached = createCachedLookup(lookup, { ttlMs: 1000, max: 2 });

    await cached(1);
    await cached(2);
    await cached(3);
    await cached(1);

    expect(lookup).toHaveBeenCalledTimes(4);
  });
});
