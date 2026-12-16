import { vi } from "vitest";
import type { GalleryDto } from "../../../../src/types/ipc.js";
import type { ExSubscriptionSource } from "../../../../src/main/services/subscription/exStep.js";

export const TOKEN = "0123456789";

export const exDto = (gid: number, tags: string[] = []): GalleryDto => ({
  id: gid,
  title: { display: `EX ${gid}` },
  type: "doujinshi",
  languageName: null,
  artists: [],
  groups: [],
  series: [],
  characters: [],
  tags: tags.map((name) => ({ type: "tag", name })),
  pageCount: 10,
  releaseDate: new Date(0),
  thumbnailUrl: "",
  translations: [],
  relatedIds: [],
  source: "ehentai",
  ehToken: TOKEN,
});

/** gid 내림차순 목록을 25개씩 잘라 커서로 넘겨 주는 가짜 EX */
export const fakeSource = (
  gids: number[],
  overrides: Partial<ExSubscriptionSource> = {},
) =>
  Object.assign(
    {
      isAvailable: vi.fn(() => true),
      searchPage: vi.fn(
        async ({
          cursor,
        }: {
          fSearch: string;
          fCats: number;
          cursor: string | null;
        }) => {
          const pageSize = 25;
          const start = cursor ? gids.indexOf(Number(cursor)) + 1 : 0;
          const slice = gids.slice(start, start + pageSize);
          const last = slice.at(-1);
          return {
            entries: slice.map((gid) => ({ gid, token: TOKEN })),
            nextCursor:
              last !== undefined && start + pageSize < gids.length
                ? String(last)
                : null,
            totalText: null,
          };
        },
      ),
      fetchDetails: vi.fn(async (entries: { gid: number }[]) =>
        entries.map(({ gid }) => exDto(gid)),
      ),
      known: vi.fn((): GalleryDto | null => null),
    },
    overrides,
  );
