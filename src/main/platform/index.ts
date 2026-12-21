import type { Logger, Platform, PlatformIpc } from "./types.js";

export type * from "./types.js";

let current: Platform | null = null;

export function installPlatform(next: Platform): void {
  current = next;
}

export function platform(): Platform {
  if (!current) {
    throw new Error(
      "플랫폼이 설치되지 않았습니다. 진입점의 첫 import가 platform/*/install 이어야 합니다.",
    );
  }
  return current;
}

// 모듈 최상위에서 import해 두고 설치 뒤에 불러도 되도록, 부르는 시점에 구현을 찾는다
export const log: Logger = {
  debug: (...args) => platform().log.debug(...args),
  info: (...args) => platform().log.info(...args),
  log: (...args) => platform().log.log(...args),
  warn: (...args) => platform().log.warn(...args),
  error: (...args) => platform().log.error(...args),
};

export const ipc: PlatformIpc = {
  handle: (channel, listener) => platform().ipc.handle(channel, listener),
  on: (channel, listener) => platform().ipc.on(channel, listener),
};
