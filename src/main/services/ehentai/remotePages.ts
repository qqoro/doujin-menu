import { app } from "electron";
import log from "electron-log";
import path from "path";
import { EH_DEFAULT_WAIT_MS, enterEhWait, isEhWaiting } from "./ehWait.js";
import { EH_REFERER, galleryUrl } from "./hosts.js";
import { createEhPageResolver, createEhResolverDeps } from "./pages.js";
import { parseGalleryPage } from "./parse.js";
import { createEhRemotePageService } from "./remotePageService.js";
import { getEhClient } from "./session.js";
import { getEhToken } from "./tokens.js";

/**
 * 앱이 공유하는 EX 바로보기 페이지 서비스.
 * 히토미 쪽과 같은 다운로더 임시 폴더를 써서 앱 시작 시의 오래된 파일 정리를 그대로 탄다.
 */
export const ehRemotePages = createEhRemotePageService({
  cacheDir: () =>
    path.join(app.getPath("userData"), "downloader_temp_thumbnails"),
  getToken: getEhToken,
  openGallery: async (gid, token) => {
    const client = getEhClient();
    const gallery = parseGalleryPage(
      await client.getHtml(galleryUrl(gid, token)),
    );
    return createEhPageResolver({
      gid,
      gallery,
      deps: createEhResolverDeps(client),
    });
  },
  fetchImage: (url) =>
    getEhClient().request(url, {
      paced: false,
      headers: { Referer: EH_REFERER },
    }),
  isWaiting: isEhWaiting,
  onStop: (problem) => {
    if (problem.kind === "limit") enterEhWait("limit", EH_DEFAULT_WAIT_MS);
    if (problem.kind === "banned") {
      enterEhWait("banned", problem.durationMs ?? EH_DEFAULT_WAIT_MS);
    }
  },
  onError: (message, error) => log.warn(`[EhRemotePages] ${message}`, error),
});
