/**
 * 다운로더 통합 모드(hitomi + EX)의 순수 계산. DOM도 IPC도 모른다.
 */

import type {
  DownloaderSources,
  EhLimits,
  EhOriginalsPause,
  EhWaitState,
  GalleryDto,
  IpcChannels,
} from "@/../types/ipc";

export type { DownloaderSources };

export const DEFAULT_SOURCES: DownloaderSources = { hitomi: true, ex: false };

/** 설정값을 읽는다. 둘 다 꺼진 값이나 모양이 다른 값은 기본값으로 본다 */
export const parseSources = (value: unknown): DownloaderSources => {
  const raw = value as Partial<DownloaderSources> | null | undefined;
  const sources = { hitomi: raw?.hitomi === true, ex: raw?.ex === true };
  return sources.hitomi || sources.ex ? sources : { ...DEFAULT_SOURCES };
};

/** 소스 하나를 켜고 끈다. 마지막 하나는 끌 수 없어 그대로 돌려준다 */
export const toggleSource = (
  sources: DownloaderSources,
  key: keyof DownloaderSources,
): DownloaderSources => {
  const next = { ...sources, [key]: !sources[key] };
  return next.hitomi || next.ex ? next : sources;
};

export const sourcesLabel = (sources: DownloaderSources): string => {
  if (sources.hitomi && sources.ex) return "전체 소스";
  return sources.ex ? "ExHentai" : "hitomi";
};

export const sameSources = (a: DownloaderSources, b: DownloaderSources) =>
  a.hitomi === b.hitomi && a.ex === b.ex;

/** hitomi에 없어 EX에서 받는 작품인지 */
export const isExOnly = (gallery: Pick<GalleryDto, "source">): boolean =>
  gallery.source === "ehentai";

/**
 * EX 건수 문구에서 숫자만 꺼내 "약 N건"으로 만든다. EX의 건수는 어림값이라
 * "about"이 없어도 "약"을 붙인다. 분류 필터를 걸면 EX가 "1,000+"처럼 하한만
 * 알려 주므로 그때는 "N건 이상"이 된다. 읽을 수 없으면 null.
 */
export const formatUnifiedTotal = (totalText: string | null): string | null => {
  if (!totalText) return null;
  const match = totalText.match(/Found (?:about )?([\d,]+)(\+?) results?/i);
  if (!match) return null;
  const count = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(count)) return null;
  const text = count.toLocaleString("ko-KR");
  return match[2] ? `${text}건 이상` : `약 ${text}건`;
};

/**
 * 페이지들을 하나의 목록으로 편다. 페이지 경계에서 같은 작품이 두 번 오면
 * (다음 페이지를 받는 사이 신작이 올라와 밀린 경우) 앞의 것만 남긴다.
 */
export const flattenPages = (
  pages: readonly { items: readonly GalleryDto[] }[],
): GalleryDto[] => {
  const seen = new Set<number>();
  const result: GalleryDto[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      result.push(item);
    }
  }
  return result;
};

/** `<input type="date">` 값이 EX 날짜 이동에 쓸 수 있는 형식인지 */
export const isSeekDate = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value);

type QueueRequest = IpcChannels["add-to-download-queue"]["request"];

/**
 * 다운로드 큐 요청. EX에만 있는 작품은 EX에서 받고, 나머지(hitomi에 있는 작품과
 * 출처 표시가 없는 hitomi 모드 결과)는 지금까지처럼 hitomi에서 받는다.
 */
export const toQueueRequest = (
  gallery: GalleryDto,
  downloadPath: string,
): QueueRequest => {
  const base = {
    galleryId: gallery.id,
    galleryTitle: gallery.title.display,
    galleryArtist: gallery.artists?.[0],
    thumbnailUrl: gallery.thumbnailUrl,
    downloadPath,
  };
  if (!isExOnly(gallery) || !gallery.ehToken) return base;
  return {
    ...base,
    source: "ehentai",
    sourceKey: `${gallery.id}/${gallery.ehToken}`,
  };
};

/** "HH:mm" (로컬 시각) */
const formatClock = (ms: number): string => {
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
};

/** 큐 팝오버의 EX 대기 배너 문구. 쉬는 중이 아니면 null */
export const ehWaitText = (state: EhWaitState): string | null => {
  if (state.until === null) return null;
  const cause =
    state.reason === "banned" ? "ExHentai IP 차단" : "ExHentai 이미지 제한";
  return `${cause}으로 대기 중 · ${formatClock(state.until)}에 다시 시도`;
};

/** 원본 쉬는 중 문구. 24시간이라 시각만으로는 오늘인지 내일인지 모른다 */
export const ehOriginalsPauseText = (
  pause: EhOriginalsPause,
  now = Date.now(),
): string | null => {
  if (pause.until === null || pause.until <= now) return null;
  const day =
    new Date(pause.until).toDateString() === new Date(now).toDateString()
      ? "오늘"
      : "내일";
  return `GP 차감이 감지되어 ${day} ${formatClock(pause.until)}까지 리샘플링으로 받습니다.`;
};

/** 한도 한 줄. 설정과 큐 팝오버가 같은 문구를 쓴다 */
export const ehLimitsText = (limits: EhLimits): string => {
  const main =
    limits.used !== null && limits.max !== null
      ? `${limits.used.toLocaleString("ko-KR")}/${limits.max.toLocaleString("ko-KR")}`
      : !limits.restricted
        ? "지금은 제한 없음"
        : "확인할 수 없음";
  const basis =
    limits.basis === "ip"
      ? " (IP 기준)"
      : limits.basis === "account"
        ? " (계정 기준)"
        : "";
  const text = `${main}${basis}`;
  return limits.gpText ? `${text} · ${limits.gpText}` : text;
};
