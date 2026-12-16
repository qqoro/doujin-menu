import { describe, expect, it, vi } from "vitest";
import {
  createMergedSearch,
  MERGED_EXPIRED_MESSAGE,
  type MergedSearchDeps,
} from "../../../../src/main/services/ehentai/mergedSearch.js";
import type { EhSearchPageResult } from "../../../../src/main/services/ehentai/search.js";
import type { GalleryDto } from "../../../../src/types/ipc.js";

const dto = (id: number, source: "hitomi" | "ehentai"): GalleryDto =>
  ({ id, source, title: { display: `#${id}` } }) as unknown as GalleryDto;

/** EX 페이지들. items는 EX가 이미 hitomi 작품으로 바꾼 결과라 source만 다르다 */
const exPages = (
  pages: { gids: number[]; hidden?: number[] }[],
): MergedSearchDeps["fetchExPage"] =>
  vi.fn(async (cursor: string | null): Promise<EhSearchPageResult> => {
    const index = cursor === null ? 0 : Number(cursor);
    const page = pages[index] ?? { gids: [] };
    return {
      items: page.gids
        .filter((gid) => !page.hidden?.includes(gid))
        .map((gid) => dto(gid, "ehentai")),
      gids: page.gids,
      nextCursor: index + 1 < pages.length ? String(index + 1) : null,
      totalText: "Found about 9 results.",
    };
  });

const setup = (
  pages: { gids: number[]; hidden?: number[] }[],
  hitomiIds: number[],
  pageSize = 3,
) => {
  const deps: MergedSearchDeps = {
    fetchExPage: exPages(pages),
    fetchHitomiIds: vi.fn(async () => hitomiIds),
    lookupHitomi: vi.fn(async (id: number) => dto(id, "hitomi")),
  };
  const merged = createMergedSearch({ pageSize });
  return { deps, merged };
};

const ids = (items: GalleryDto[]) => items.map((item) => item.id);

/** 끝까지 넘기며 모든 페이지를 모은다 */
const readAll = async (
  merged: ReturnType<typeof createMergedSearch>,
  deps: MergedSearchDeps,
  seek: string | null = null,
) => {
  const pages: number[][] = [];
  let cursor: string | null = null;
  do {
    const page = await merged.search({ cursor, seek }, deps);
    pages.push(ids(page.items));
    cursor = page.nextCursor;
  } while (cursor);
  return pages;
};

describe("createMergedSearch", () => {
  it("두 목록을 id 내림차순으로 섞고, 양쪽에 있는 작품은 EX 쪽 하나만 남긴다", async () => {
    const { deps, merged } = setup(
      [{ gids: [100, 90] }, { gids: [80, 70] }],
      [95, 90, 80, 75, 60],
    );

    const pages = await readAll(merged, deps);

    expect(pages.flat()).toEqual([100, 95, 90, 80, 75, 70, 60]);
    expect(pages.map((page) => page.length)).toEqual([3, 3, 1]);
  });

  it("hitomi 작품은 hitomi 카드로, 양쪽 작품은 EX가 준 카드로 나온다", async () => {
    const { deps, merged } = setup([{ gids: [100] }], [100, 95]);

    const page = await merged.search({ cursor: null }, deps);

    expect(page.items.map((item) => [item.id, item.source])).toEqual([
      [100, "ehentai"],
      [95, "hitomi"],
    ]);
    expect(deps.lookupHitomi).toHaveBeenCalledTimes(1);
  });

  it("EX가 차단 태그로 거른 작품을 hitomi 쪽에서 다시 내지 않는다", async () => {
    const { deps, merged } = setup([{ gids: [100, 90], hidden: [90] }], [90]);

    expect((await readAll(merged, deps)).flat()).toEqual([100]);
  });

  it("날짜 이동이면 EX가 시작한 id보다 큰 hitomi 작품은 건너뛴다", async () => {
    const { deps, merged } = setup([{ gids: [50, 40] }], [70, 45, 30]);

    expect((await readAll(merged, deps, "2025-01-01")).flat()).toEqual([
      50, 45, 40, 30,
    ]);
    expect(deps.fetchExPage).toHaveBeenCalledWith(null, "2025-01-01");
  });

  it("같은 커서를 다시 물으면 만들어 둔 페이지를 그대로 준다", async () => {
    const { deps, merged } = setup([{ gids: [100, 90, 80, 70] }], []);
    const first = await merged.search({ cursor: null }, deps);

    const again = await merged.search({ cursor: first.nextCursor }, deps);
    const repeat = await merged.search({ cursor: first.nextCursor }, deps);

    expect(repeat).toBe(again);
    expect(deps.fetchExPage).toHaveBeenCalledTimes(1);
  });

  it("모르는 커서는 다시 검색하라고 알린다", async () => {
    const { deps, merged } = setup([{ gids: [1] }], []);
    await expect(merged.search({ cursor: "m99.1" }, deps)).rejects.toThrow(
      MERGED_EXPIRED_MESSAGE,
    );
  });

  it("실패한 페이지는 다시 요청하면 새로 만든다", async () => {
    const { deps, merged } = setup([{ gids: [100] }], [95]);
    vi.mocked(deps.fetchHitomiIds).mockRejectedValueOnce(new Error("x"));

    await expect(merged.search({ cursor: null }, deps)).rejects.toThrow("x");
    // 첫 페이지가 실패하면 렌더러는 커서 없이 다시 검색한다
    const page = await merged.search({ cursor: null }, deps);
    expect(ids(page.items)).toEqual([100, 95]);
  });

  it("hitomi 정보를 못 읽은 작품은 빼고 나머지를 준다", async () => {
    const { deps, merged } = setup([{ gids: [] }], [95, 94]);
    vi.mocked(deps.lookupHitomi).mockImplementation(async (id) =>
      id === 95 ? null : dto(id, "hitomi"),
    );

    expect((await readAll(merged, deps)).flat()).toEqual([94]);
  });
});
