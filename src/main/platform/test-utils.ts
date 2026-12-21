import os from "os";
import path from "path";
import { installPlatform } from "./index.js";
import type {
  InvokeListener,
  KeyValueStore,
  Platform,
  StoreShape,
  PushTarget,
} from "./types.js";

export interface TestPlatform extends Platform {
  /** ipc.handle / ipc.on으로 등록된 리스너 */
  handlers: Map<string, InvokeListener>;
  /** 기본 windows()의 창으로 보낸 것 */
  sent: { channel: string; args: unknown[] }[];
  trashed: string[];
}

export function createMemoryStore<T extends StoreShape>(
  defaults: T,
): KeyValueStore<T> {
  const data = structuredClone(defaults) as T;
  const listeners = new Map<
    keyof T,
    Set<(next?: unknown, previous?: unknown) => void>
  >();

  const change = (key: keyof T, next: unknown) => {
    const previous = data[key];
    if (Object.is(previous, next)) return;
    if (next === undefined) delete data[key];
    else data[key] = next as T[keyof T];
    for (const listener of listeners.get(key) ?? []) listener(next, previous);
  };

  return {
    get store() {
      return { ...data };
    },
    path: "memory",
    get: ((key: keyof T, fallback?: unknown) =>
      data[key] ?? fallback) as KeyValueStore<T>["get"],
    set: (key, value) => change(key, value),
    delete: (key) => change(key, undefined),
    onDidChange: (key, callback) => {
      const set = listeners.get(key) ?? new Set();
      listeners.set(key, set);
      const listener = callback as (next?: unknown, previous?: unknown) => void;
      set.add(listener);
      return () => set.delete(listener);
    },
  };
}

let counter = 0;

/** 테스트용 플랫폼을 설치하고 돌려준다. 넘긴 값이 기본 구현을 덮는다 */
export function installTestPlatform(
  overrides: Partial<Platform> = {},
): TestPlatform {
  const root = path.join(
    os.tmpdir(),
    `doujin-menu-test-${process.pid}-${counter++}`,
  );
  const handlers = new Map<string, InvokeListener>();
  const sent: TestPlatform["sent"] = [];
  const trashed: string[] = [];
  const window: PushTarget = {
    send: (channel, ...args) => sent.push({ channel, args }),
  };
  const noop = () => {};

  const test: TestPlatform = {
    kind: "node",
    paths: {
      userData: root,
      temp: path.join(root, "temp"),
      logs: path.join(root, "logs"),
      logFile: path.join(root, "logs", "main.log"),
      migrations: path.join(root, "migrations"),
    },
    app: { version: "0.0.0-test", locale: "ko", isPackaged: false },
    ipc: {
      handle: (channel, listener) => handlers.set(channel, listener),
      on: (channel, listener) => handlers.set(channel, listener),
    },
    log: { debug: noop, info: noop, log: noop, warn: noop, error: noop },
    createStore: ({ defaults }) => createMemoryStore(defaults),
    windows: () => [window],
    trashItem: async (target) => {
      trashed.push(target);
    },
    restart: noop,
    ...overrides,
    handlers,
    sent,
    trashed,
  };
  installPlatform(test);
  return test;
}
