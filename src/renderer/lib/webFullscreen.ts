/** `Document`에서 전체 화면에 쓰는 부분 */
export interface FullscreenDocument {
  readonly fullscreenEnabled: boolean;
  readonly fullscreenElement: unknown;
  readonly documentElement: { requestFullscreen(): Promise<void> };
  exitFullscreen(): Promise<void>;
  addEventListener(type: string, listener: () => void, capture: boolean): void;
  removeEventListener(
    type: string,
    listener: () => void,
    capture: boolean,
  ): void;
}

export interface WebFullscreen {
  isActive(): boolean;
  set(on: boolean): void;
  toggle(): void;
}

// 브라우저가 사용자 입력으로 쳐 주는 이벤트
const GESTURE_EVENTS = ["pointerup", "keydown"] as const;

/** 브라우저에서 Electron 창의 전체 화면 채널을 대신하는 구현 */
export function createWebFullscreen(doc: FullscreenDocument): WebFullscreen {
  let cancelWaiting: (() => void) | null = null;

  const isActive = () => doc.fullscreenElement != null;

  const request = () => doc.documentElement.requestFullscreen();

  // 브라우저는 사용자 입력 직후에만 전체 화면을 허용한다. 주소로 바로 들어온
  // 뷰어처럼 입력 없이 요청하면 거부되므로 다음 입력 때 한 번 더 요청한다
  const waitForGesture = () => {
    const onGesture = () => {
      cancelWaiting?.();
      request().catch(() => {});
    };
    for (const type of GESTURE_EVENTS) {
      doc.addEventListener(type, onGesture, true);
    }
    cancelWaiting = () => {
      for (const type of GESTURE_EVENTS) {
        doc.removeEventListener(type, onGesture, true);
      }
      cancelWaiting = null;
    };
  };

  const set = (on: boolean) => {
    cancelWaiting?.();
    // iPhone Safari는 페이지 전체 화면을 지원하지 않는다
    if (!doc.fullscreenEnabled || on === isActive()) return;
    if (on) request().catch(waitForGesture);
    else doc.exitFullscreen().catch(() => {});
  };

  return { isActive, set, toggle: () => set(!isActive()) };
}
