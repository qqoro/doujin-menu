import { IS_REMOTE } from "./runtime";

const PAGE_PREFIX = "doujin-menu://";

const safeDecode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * file:/// 뒤의 부분을 파일 경로로 되돌린다.
 * 윈도우는 C:/... 로 시작하고, 리눅스 서버는 /data/... 의 맨 앞 /가 file:///에 합쳐져 있다.
 * 그 /를 돌려놓지 않으면 서버가 실행 폴더 기준의 상대 경로로 읽어 표지가 전부 404가 된다.
 */
const fromFileUrlPath = (rest: string) => {
  const decoded = safeDecode(rest);
  return /^[A-Za-z]:[\\/]/.test(decoded) ? decoded : `/${decoded}`;
};

/**
 * Electron 전용 이미지 주소(`doujin-menu://`, `file://`)를 휴대폰 브라우저가
 * 받을 수 있는 서버 경로로 바꾼다. Electron에서는 그대로 돌려준다.
 */
export function toMediaUrl(url: string, web: boolean = IS_REMOTE): string {
  if (!web || !url) return url;

  if (url.startsWith(PAGE_PREFIX)) {
    return `/media/page/${url.slice(PAGE_PREFIX.length)}`;
  }

  if (url.startsWith("file://")) {
    // 윈도우 경로에는 ?가 올 수 없으므로 첫 ?부터를 쿼리(캐시 버전)로 본다
    const queryStart = url.indexOf("?");
    const location = queryStart === -1 ? url : url.slice(0, queryStart);
    const query = queryStart === -1 ? "" : url.slice(queryStart + 1);

    // pathToFileURL이 만든 file:///C:/... 는 퍼센트 인코딩돼 있고,
    // 표지처럼 직접 이어 붙인 file://C:\... 는 인코딩돼 있지 않다
    const filePath = location.startsWith("file:///")
      ? fromFileUrlPath(location.slice("file:///".length))
      : location.slice("file://".length);

    return `/media/file?path=${encodeURIComponent(filePath)}${query ? `&${query}` : ""}`;
  }

  return url;
}
