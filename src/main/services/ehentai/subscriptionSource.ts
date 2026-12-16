/**
 * 구독 폴러가 쓰는 EX 검색. 쿠키·쉬는 중 상태·토큰 기억을 여기서 묶는다.
 */
import { store } from "../../handlers/configHandler.js";
import type { ExSubscriptionSource } from "../subscription/exStep.js";
import { EH_DEFAULT_WAIT_MS, enterEhWait, isEhWaiting } from "./ehWait.js";
import { EhError } from "./errors.js";
import { fetchGdata, toEhGalleryDto } from "./gdata.js";
import { getKnownEhGallery, rememberEhGallery } from "./knownGalleries.js";
import { parseSearchPage } from "./parse.js";
import { buildEhSearchUrl } from "./search.js";
import { getEhClient } from "./session.js";
import { rememberEhToken } from "./tokens.js";

/** 한도·차단이면 EX 쉬는 중으로 들어간 뒤 그대로 던진다 */
const withEhWait = async <T>(task: () => Promise<T>): Promise<T> => {
  try {
    return await task();
  } catch (error) {
    if (error instanceof EhError) {
      const { problem } = error;
      if (problem.kind === "limit") enterEhWait("limit", EH_DEFAULT_WAIT_MS);
      if (problem.kind === "banned") {
        enterEhWait("banned", problem.durationMs ?? EH_DEFAULT_WAIT_MS);
      }
    }
    throw error;
  }
};

export const ehSubscriptionSource: ExSubscriptionSource = {
  isAvailable: () => !!store.get("ehentaiCookie") && !isEhWaiting(),
  searchPage: (request) =>
    withEhWait(async () => {
      const page = parseSearchPage(
        await getEhClient().getHtml(buildEhSearchUrl(request)),
      );
      for (const { gid, token } of page.entries) rememberEhToken(gid, token);
      return page;
    }),
  fetchDetails: (entries) =>
    withEhWait(async () => {
      const dtos = (await fetchGdata(getEhClient(), entries)).map(
        toEhGalleryDto,
      );
      for (const dto of dtos) rememberEhGallery(dto);
      return dtos;
    }),
  known: getKnownEhGallery,
};
