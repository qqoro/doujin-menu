/**
 * 원본 이미지를 GP 없이 받을 수 있는지 (ehwiki 2023-11 기준).
 *
 * - 올라온 지 90일 이내면 무료
 * - 365일 이내면 피크 시간(UTC 월–토 14–20시, 일 05–20시)만 아니면 무료
 * 나머지는 임시 할당량, 그다음 GP를 쓴다. 이 계산이 GP를 지키는 1차 방어선이다.
 */
import type { EhOriginalsMode } from "../../../types/ipc.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export const isPeakHour = (nowMs: number): boolean => {
  const now = new Date(nowMs);
  const hour = now.getUTCHours();
  const startHour = now.getUTCDay() === 0 ? 5 : 14;
  return hour >= startHour && hour < 20;
};

export const isOriginalFree = (postedMs: number, nowMs: number): boolean => {
  const age = nowMs - postedMs;
  if (age < 90 * DAY_MS) return true;
  return age < 365 * DAY_MS && !isPeakHour(nowMs);
};

/**
 * 이 갤러리에 쓸 원본 모드. free인데 원본을 쉬는 중이거나 시작 시점에 무료가 아니면
 * off로 받는다. always는 그대로다
 */
export const resolveOriginalsMode = ({
  configured,
  postedMs,
  now,
  paused,
}: {
  configured: EhOriginalsMode;
  postedMs: number;
  now: number;
  paused: boolean;
}): EhOriginalsMode => {
  if (configured !== "free") return configured;
  if (paused) return "off";
  return isOriginalFree(postedMs, now) ? "free" : "off";
};

/** /fullimg/ 요청 결과. 리디렉션 대상이 있으면 받고, 없으면 그 응답 본문을 남긴다 */
export type OriginalRedirect =
  { kind: "location"; url: string } | { kind: "denied"; body: string };

/** 로그인 화면으로 돌려보내면 원본을 받을 수 없는 상태다 */
export const classifyOriginalRedirect = (
  location: string,
): OriginalRedirect => {
  try {
    const url = new URL(location);
    if (url.hostname.startsWith("forums.") || /login/i.test(url.href)) {
      return { kind: "denied", body: "" };
    }
    return { kind: "location", url: url.href };
  } catch {
    return { kind: "denied", body: "" };
  }
};
