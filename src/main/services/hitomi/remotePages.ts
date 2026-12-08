import { app } from "electron";
import log from "electron-log";
import path from "path";
import { hitomi } from "./client.js";
import { resolvePageUrl } from "./gallery.js";
import { createRemotePageService } from "./remotePageService.js";

/**
 * 앱이 공유하는 원격 페이지 서비스.
 * 다운로더 임시 폴더를 같이 써서 앱 시작 시의 오래된 파일 정리를 그대로 탄다.
 */
export const remotePages = createRemotePageService({
  cacheDir: () =>
    path.join(app.getPath("userData"), "downloader_temp_thumbnails"),
  retrieveGallery: (galleryId) => hitomi.galleries.retrieve(galleryId),
  resolveUrl: resolvePageUrl,
  onError: (message, error) => log.warn(`[RemotePages] ${message}`, error),
});
