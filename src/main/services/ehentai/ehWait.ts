/**
 * 앱 전체가 공유하는 EX 쉬는 중 상태. 설정 저장소와 브로드캐스트에 묶여 있다.
 * 로직은 waitState.ts에 있다.
 */
import type { EhWaitReason, EhWaitState } from "../../../types/ipc.js";
import { store } from "../../handlers/configHandler.js";
import { broadcast } from "../../utils/broadcast.js";
import { createEhWaitState } from "./waitState.js";

/** 한도에 걸렸을 때, 그리고 차단 기간을 읽지 못했을 때 쉬는 시간 */
export const EH_DEFAULT_WAIT_MS = 60 * 60 * 1000;

const controller = createEhWaitState({
  read: () => ({
    until: store.get("ehentaiWaitUntil", null) ?? null,
    reason: store.get("ehentaiWaitReason", null) ?? null,
  }),
  write: (state) => {
    store.set("ehentaiWaitUntil", state.until);
    store.set("ehentaiWaitReason", state.reason);
  },
  notify: (state) => broadcast("ehentai-wait-changed", state),
});

export const enterEhWait = (reason: EhWaitReason, durationMs: number): void =>
  controller.enter(reason, durationMs);

export const getEhWait = (): EhWaitState => controller.get();

export const isEhWaiting = (): boolean => controller.isWaiting();

export const resumeEhNow = (): void => controller.resumeNow();

export const restoreEhWait = (): void => controller.restore();

/** 대기가 풀리면 부를 함수. 다운로드 큐가 등록한다 */
export const setEhWaitResumeListener = (listener: () => void): void =>
  controller.setResumeListener(listener);
