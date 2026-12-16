/**
 * e-hentai 응답에서 "정상 페이지가 아닌" 경우를 가려낸다.
 *
 * 사이트는 오류를 상태 코드가 아니라 200 응답의 본문 문구로 알려 준다.
 * 문구는 gallery-dl, E-Hentai-Downloader, EhViewer, JHenTai가 쓰는 것을 모았다.
 */

export type EhProblem =
  | { kind: "limit" }
  | { kind: "banned"; durationMs: number | null }
  | { kind: "sadPanda" }
  | { kind: "needGp" }
  | { kind: "originalDenied" };

const MESSAGES: Record<EhProblem["kind"], string> = {
  limit: "ExHentai 이미지 한도에 걸렸습니다.",
  banned: "ExHentai에서 IP가 일시 차단되었습니다.",
  sadPanda: "ExHentai 쿠키가 올바르지 않거나 만료되었습니다.",
  needGp: "원본 이미지를 받으려면 GP가 필요합니다.",
  originalDenied: "원본 이미지를 받을 수 없습니다.",
};

export class EhError extends Error {
  constructor(readonly problem: EhProblem) {
    super(MESSAGES[problem.kind]);
    this.name = "EhError";
  }
}

interface HeaderReader {
  get(name: string): string | null;
}

const LIMIT_PHRASES = [
  "You have exceeded your image viewing limits",
  "do not have sufficient GP to buy",
];

const parseBanDuration = (body: string): number | null => {
  const match = body.match(
    /expires in (?:(\d+) hours?)?(?:\s*and\s*)?(?:(\d+) minutes?)?/,
  );
  if (!match || (!match[1] && !match[2])) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  return (hours * 60 + minutes) * 60_000;
};

export const classifyEhResponse = (
  body: string,
  headers: HeaderReader,
): EhProblem | null => {
  // 쿠키가 없거나 EX 권한이 없으면 빈 본문만 온다. 정상 빈 응답은 Cache-Control이 붙는다
  if (body.length === 0 && !headers.get("cache-control")) {
    return { kind: "sadPanda" };
  }
  if (LIMIT_PHRASES.some((phrase) => body.includes(phrase))) {
    return { kind: "limit" };
  }
  if (body.includes("requires GP, and you do not have enough")) {
    return { kind: "needGp" };
  }
  if (/(Your|This) IP address has been temporarily banned/.test(body)) {
    return { kind: "banned", durationMs: parseBanDuration(body) };
  }
  return null;
};

/** 한도를 넘기면 실제 이미지 대신 이 두 주소 중 하나가 내려온다 */
const LIMIT_IMAGE_URLS = new Set([
  "ehgt.org/g/509.gif",
  "exhentai.org/img/509.gif",
]);

export const is509Url = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return LIMIT_IMAGE_URLS.has(`${parsed.host}${parsed.pathname}`);
  } catch {
    return false;
  }
};
