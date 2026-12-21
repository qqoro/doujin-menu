import { log } from "../../platform/index.js";
import sharp from "sharp";
import { EH_DEFAULT_WAIT_MS, enterEhWait, isEhWaiting } from "./ehWait.js";
import { createEhGalleryThumbService } from "./galleryThumbService.js";
import { EH_REFERER, galleryUrl } from "./hosts.js";
import { getEhClient } from "./session.js";
import { getEhToken } from "./tokens.js";

/** 앱이 공유하는 EX 미리보기 썸네일 서비스 */
export const ehGalleryThumbs = createEhGalleryThumbService({
  getToken: getEhToken,
  fetchGalleryHtml: (gid, token, p) =>
    getEhClient().getHtml(
      p === 0 ? galleryUrl(gid, token) : `${galleryUrl(gid, token)}?p=${p}`,
    ),
  fetchImage: (url) =>
    getEhClient().request(url, {
      paced: false,
      headers: { Referer: EH_REFERER },
    }),
  crop: async (sprite, rect) => {
    const image = sharp(sprite);
    const { width = 0, height = 0 } = await image.metadata();
    // 스프라이트 끝 칸은 표시 크기보다 좁게 잘려 있을 수 있다
    const left = Math.min(rect.left, Math.max(0, width - 1));
    const top = Math.min(rect.top, Math.max(0, height - 1));
    return image
      .extract({
        left,
        top,
        width: Math.max(1, Math.min(rect.width, width - left)),
        height: Math.max(1, Math.min(rect.height, height - top)),
      })
      .webp()
      .toBuffer();
  },
  isWaiting: isEhWaiting,
  onStop: (problem) => {
    if (problem.kind === "limit") enterEhWait("limit", EH_DEFAULT_WAIT_MS);
    if (problem.kind === "banned") {
      enterEhWait("banned", problem.durationMs ?? EH_DEFAULT_WAIT_MS);
    }
  },
  onError: (message, error) => log.warn(`[EhGalleryThumbs] ${message}`, error),
});
