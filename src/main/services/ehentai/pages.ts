/**
 * EX 갤러리의 장별 이미지 주소를 푼다.
 *
 * 장 N의 imgkey는 장 N-1의 응답("다음 장" 링크)에서만 나온다. 갤러리 페이지를 넘겨 가며
 * 링크를 모으지 않으므로, 중간 장을 처음 요청하면 앞 장들을 차례로 풀어 가며 찾아간다.
 * - 1장: /s/ 페이지 HTML (showkey도 여기서 얻는다)
 * - 2장부터: api.php showpage. 실패하면 그 장의 /s/ 페이지 HTML로 다시 푼다
 */
import type { EhClient } from "./client.js";
import { classifyEhResponse, EhError } from "./errors.js";
import { EH_API_URL } from "./gdata.js";
import {
  parseShowPageHtml,
  parseShowpageJson,
  type EhGalleryPage,
  type EhPageImage,
} from "./parse.js";

export interface EhPageResolverDeps {
  getHtml(url: string): Promise<string>;
  postJson(url: string, body: unknown): Promise<unknown>;
}

/** showpage 응답도 본문 문구로 오류를 알린다. JSON으로 읽기 전에 거른다 */
export const createEhResolverDeps = (client: EhClient): EhPageResolverDeps => ({
  getHtml: (url) => client.getHtml(url),
  postJson: async (url, body) => {
    const response = await client.request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    const problem = classifyEhResponse(text, response.headers);
    if (problem) throw new EhError(problem);
    return JSON.parse(text);
  },
});

export interface EhPageResolver {
  readonly pageCount: number;
  /** 1부터 센다 */
  resolve(page: number): Promise<EhPageImage>;
  /** 그 장의 nl 값을 붙여 /s/ 페이지를 다시 읽는다. 다른 이미지 서버가 배정된다 */
  reload(page: number): Promise<EhPageImage>;
  /** 받아 둔 주소를 버린다. 다음 resolve가 새로 푼다 */
  invalidate(page: number): void;
}

const imgkeyOf = (pageUrl: string): string => {
  const match = pageUrl.match(/\/s\/([0-9a-f]{10})\//);
  if (!match)
    throw new Error(`첫 장 주소 형식이 올바르지 않습니다: ${pageUrl}`);
  return match[1];
};

export const createEhPageResolver = ({
  gid,
  gallery,
  deps,
}: {
  gid: number;
  gallery: EhGalleryPage;
  deps: EhPageResolverDeps;
}): EhPageResolver => {
  const origin = new URL(gallery.firstPageUrl).origin;
  const apiUrl = gallery.apiUrl ?? EH_API_URL;
  const imgkeys = new Map<number, string>([
    [1, imgkeyOf(gallery.firstPageUrl)],
  ]);
  const resolved = new Map<number, EhPageImage>();
  let showkey: string | null = null;

  // 장 주소 풀기는 한 번에 하나씩. 바로보기처럼 여러 장을 동시에 부르는 쪽이 있어도
  // 같은 장을 두 번 풀거나 체인을 꼬지 않게 한다
  let chain: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task, task);
    chain = run.catch(() => undefined);
    return run;
  };

  const pageUrl = (page: number, imgkey: string) =>
    `${origin}/s/${imgkey}/${gid}-${page}`;

  const store = (page: number, image: EhPageImage): EhPageImage => {
    resolved.set(page, image);
    if (image.showkey) showkey = image.showkey;
    if (image.nextImgKey && page < gallery.pageCount) {
      imgkeys.set(page + 1, image.nextImgKey);
    }
    return image;
  };

  const fromHtml = async (page: number, imgkey: string, nl?: string) => {
    const query = nl ? `?nl=${encodeURIComponent(nl)}` : "";
    return store(
      page,
      parseShowPageHtml(await deps.getHtml(`${pageUrl(page, imgkey)}${query}`)),
    );
  };

  const fromApi = async (page: number, imgkey: string) => {
    if (page === 1 || !showkey) return fromHtml(page, imgkey);
    try {
      const json = await deps.postJson(apiUrl, {
        method: "showpage",
        gid,
        page,
        imgkey,
        showkey,
      });
      return store(page, parseShowpageJson(json));
    } catch (error) {
      if (error instanceof EhError) throw error;
      return fromHtml(page, imgkey);
    }
  };

  const keyFor = async (page: number): Promise<string> => {
    let known = page;
    while (!imgkeys.has(known)) known--;
    for (let current = known; current < page; current++) {
      if (imgkeys.has(current + 1)) continue;
      const image =
        resolved.get(current) ??
        (await fromApi(current, imgkeys.get(current)!));
      if (!image.nextImgKey || !imgkeys.has(current + 1)) {
        throw new Error(`${current + 1}번째 장의 주소를 찾지 못했습니다.`);
      }
    }
    return imgkeys.get(page)!;
  };

  const checkRange = (page: number) => {
    if (!Number.isInteger(page) || page < 1 || page > gallery.pageCount) {
      throw new Error(`없는 장입니다: ${page}`);
    }
  };

  return {
    pageCount: gallery.pageCount,
    resolve: (page) =>
      exclusive(async () => {
        checkRange(page);
        const cached = resolved.get(page);
        if (cached) return cached;
        return fromApi(page, await keyFor(page));
      }),
    reload: (page) =>
      exclusive(async () => {
        checkRange(page);
        const nl = resolved.get(page)?.nlKey ?? undefined;
        return fromHtml(page, await keyFor(page), nl);
      }),
    invalidate: (page) => {
      resolved.delete(page);
    },
  };
};
