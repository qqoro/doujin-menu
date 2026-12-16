import { toMediaUrl } from "./mediaUrl";

/**
 * 받지 않은 히토미 갤러리의 페이지 주소. 원본 URL이 아니라 "갤러리 id + 페이지
 * 번호"라서 만료가 없고, 메인 프로세스가 요청마다 원본 주소를 새로 푼다.
 */
export const remotePageUrl = (
  galleryId: number,
  pageIndex: number,
  web?: boolean,
): string => toMediaUrl(`doujin-menu://hitomi/${galleryId}/${pageIndex}`, web);

export const remotePageUrls = (
  galleryId: number,
  pageCount: number,
  web?: boolean,
): string[] =>
  Array.from({ length: Math.max(0, pageCount) }, (_, index) =>
    remotePageUrl(galleryId, index, web),
  );

/** 받지 않은 갤러리를 뷰어로 여는 경로 */
export const galleryViewerPath = (galleryId: number): string =>
  `/viewer/hitomi/${galleryId}`;

/** 받지 않은 EX 갤러리의 페이지 주소. 히토미 쪽과 같이 gid + 페이지 번호다 */
export const ehRemotePageUrls = (
  gid: number,
  pageCount: number,
  web?: boolean,
): string[] =>
  Array.from({ length: Math.max(0, pageCount) }, (_, index) =>
    toMediaUrl(`doujin-menu://ehentai/${gid}/${index}`, web),
  );

/** 받지 않은 EX 갤러리의 페이지 썸네일 주소. 미리보기용이라 크기가 작다 */
export const ehThumbUrls = (
  gid: number,
  pageCount: number,
  web?: boolean,
): string[] =>
  Array.from({ length: Math.max(0, pageCount) }, (_, index) =>
    toMediaUrl(`doujin-menu://ehentai-thumb/${gid}/${index}`, web),
  );

/**
 * EX 갤러리를 뷰어로 여는 경로. 토큰을 주소에 실어 두어 새 창이나 앱 재시작 뒤에도
 * 뷰어가 메인 프로세스에 토큰을 다시 알려 줄 수 있다
 */
export const ehGalleryViewerPath = (gid: number, token: string): string =>
  `/viewer/ehentai/${gid}?token=${encodeURIComponent(token)}`;

/**
 * 같은 주소를 다시 요청하게 만든다. `<img>`는 src가 그대로면 실패한 요청을
 * 다시 보내지 않는다. 서버는 쿼리를 보지 않는다.
 */
export const withRetryParam = (url: string, attempt: number): string =>
  attempt <= 0 ? url : `${url}${url.includes("?") ? "&" : "?"}retry=${attempt}`;

/** 재시도 간격(ms). 1초에서 시작해 두 배씩 늘고 8초에서 멈춘다 */
export const retryDelay = (attempt: number): number =>
  Math.min(1000 * 2 ** attempt, 8000);

/** 지금 페이지 뒤로 미리 받아 둘 페이지 번호(1부터) */
export const pagesToPreload = (
  currentPage: number,
  totalPages: number,
  ahead: number,
): number[] => {
  const pages: number[] = [];
  for (
    let page = currentPage + 1;
    page <= Math.min(totalPages, currentPage + ahead);
    page++
  ) {
    pages.push(page);
  }
  return pages;
};
