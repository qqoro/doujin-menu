/** 메인 → 렌더러 푸시를 받는 쪽. Electron 창의 webContents나 웹 클라이언트 */
export interface PushTarget {
  send(channel: string, ...args: unknown[]): void;
}

export interface InvokeEvent {
  sender: PushTarget;
}

// 채널마다 인자 타입이 달라 등록 지점에서는 좁힐 수 없다
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type InvokeListener = (event: InvokeEvent, ...args: any[]) => unknown;

// electron-store와 같은 제약. interface로 선언한 설정 타입은 unknown 인덱스를 만족하지 못한다
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type StoreShape = Record<string, any>;

export interface KeyValueStore<T extends StoreShape> {
  readonly store: T;
  readonly path: string;
  get<K extends keyof T>(key: K): T[K];
  get<K extends keyof T>(key: K, fallback: Required<T>[K]): Required<T>[K];
  // 선언되지 않은 키(옛 설정 이름)를 읽을 때 쓴다
  get<K extends string, V = unknown>(key: Exclude<K, keyof T>, fallback?: V): V;
  set<K extends keyof T>(key: K, value: T[K]): void;
  delete(key: keyof T): void;
  /** 돌려주는 함수를 부르면 구독이 풀린다 */
  onDidChange<K extends keyof T>(
    key: K,
    callback: (next?: T[K], previous?: T[K]) => void,
  ): () => void;
}

export interface Logger {
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface PlatformPaths {
  userData: string;
  temp: string;
  logs: string;
  logFile: string;
  migrations: string;
}

export interface PlatformAppInfo {
  version: string;
  locale: string;
  isPackaged: boolean;
}

export interface PlatformIpc {
  handle(channel: string, listener: InvokeListener): void;
  on(channel: string, listener: InvokeListener): void;
}

export interface Platform {
  kind: "electron" | "node";
  paths: PlatformPaths;
  app: PlatformAppInfo;
  ipc: PlatformIpc;
  log: Logger;
  createStore<T extends StoreShape>(options: {
    name?: string;
    defaults: T;
  }): KeyValueStore<T>;
  /** 열려 있는 창들. 서버에서는 빈 배열 */
  windows(): PushTarget[];
  trashItem(path: string): Promise<void>;
  /** 프로세스를 다시 시작한다 */
  restart(): void;
}
