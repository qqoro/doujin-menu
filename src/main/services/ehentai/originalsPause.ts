/**
 * 무료일 때만 모드에서 GP 차감을 감지하면 원본을 쉬는 상태. 쉬는 동안은 무료로
 * 판정된 작품도 리샘플링으로 받는다. 사용자가 고른 모드는 건드리지 않는다.
 */
import type { EhOriginalsPause } from "../../../types/ipc.js";
import { store } from "../../handlers/configHandler.js";
import { broadcast } from "../../utils/broadcast.js";

export const ORIGINALS_PAUSE_MS = 24 * 60 * 60 * 1000;

const write = (until: number | null) => {
  store.set("ehentaiOriginalsPausedUntil", until);
  broadcast("ehentai-originals-pause-changed", { until });
};

/** 지난 시각은 쉬지 않는 것으로 본다 */
export const getOriginalsPause = (now = Date.now()): EhOriginalsPause => {
  const until = store.get("ehentaiOriginalsPausedUntil", null) ?? null;
  return { until: until !== null && until > now ? until : null };
};

export const pauseOriginals = (now = Date.now()): void =>
  write(now + ORIGINALS_PAUSE_MS);

export const resumeOriginalsNow = (): void => write(null);
