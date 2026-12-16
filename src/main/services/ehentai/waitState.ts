/**
 * EX 쉬는 중 상태.
 *
 * 이미지 한도나 IP 차단에 걸리면 EX 요청 전체를 멈춘다(한도는 IP 단위라 다운로드와
 * 바로보기가 같이 쉰다). 히토미 다운로드는 계속 돈다. 종료 시각은 설정에 남겨
 * 앱을 다시 켜도 남은 시간만큼 더 쉰다.
 */
import type { EhWaitReason, EhWaitState } from "../../../types/ipc.js";

/** setTimeout이 받을 수 있는 최대 지연 */
const MAX_TIMER_MS = 2 ** 31 - 1;

export interface EhWaitDeps {
  read(): EhWaitState;
  write(state: EhWaitState): void;
  notify(state: EhWaitState): void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface EhWaitController {
  get(): EhWaitState;
  isWaiting(): boolean;
  /** 이미 더 늦게 끝나는 대기가 있으면 그쪽을 유지한다 */
  enter(reason: EhWaitReason, durationMs: number): void;
  /** 대기를 풀고 재개 리스너를 부른다 */
  resumeNow(): void;
  /** 저장된 상태를 읽어 남은 시간을 다시 건다. 이미 지났으면 바로 재개한다 */
  restore(): void;
  setResumeListener(listener: () => void): void;
}

const IDLE: EhWaitState = { until: null, reason: null };

export const createEhWaitState = ({
  read,
  write,
  notify,
  now = Date.now,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (handle) => clearTimeout(handle as NodeJS.Timeout),
}: EhWaitDeps): EhWaitController => {
  let state: EhWaitState = IDLE;
  let timer: unknown = null;
  let onResume: () => void = () => undefined;

  const cancelTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const schedule = () => {
    cancelTimer();
    if (state.until === null) return;
    const remaining = Math.max(0, state.until - now());
    timer = setTimer(
      () => {
        timer = null;
        // 최대 지연에 잘려 일찍 깬 경우 남은 시간을 다시 건다
        if (state.until !== null && state.until > now()) schedule();
        else resumeNow();
      },
      Math.min(remaining, MAX_TIMER_MS),
    );
  };

  const set = (next: EhWaitState) => {
    state = next;
    write(next);
    notify(next);
  };

  const resumeNow = () => {
    cancelTimer();
    if (state.until !== null) set(IDLE);
    onResume();
  };

  return {
    get: () => state,
    isWaiting: () => state.until !== null && state.until > now(),
    enter(reason, durationMs) {
      const until = now() + durationMs;
      if (state.until !== null && state.until >= until) return;
      set({ until, reason });
      schedule();
    },
    resumeNow,
    restore() {
      const saved = read();
      if (saved.until === null) {
        state = IDLE;
        return;
      }
      if (saved.until <= now()) {
        state = saved;
        resumeNow();
        return;
      }
      state = saved;
      schedule();
    },
    setResumeListener(listener) {
      onResume = listener;
    },
  };
};
