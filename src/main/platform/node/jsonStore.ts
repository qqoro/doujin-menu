import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "fs";
import { dirname } from "path";
import { isDeepStrictEqual } from "util";
import type { KeyValueStore, StoreShape } from "../types.js";

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

// 프로토타입이 없는 객체에 담는다. __proto__ 같은 키가 다른 키의 값인 척하지 못한다
const emptyRecord = (): Record<string, unknown> =>
  Object.create(null) as Record<string, unknown>;

/**
 * 깨진 파일은 지우지 않고 옆으로 옮긴다.
 * 라이브러리 폴더 목록 같은 것이 그 안에 있어서, 기본값으로 덮어쓰면 되찾을 수 없다.
 */
const readSaved = (filePath: string): Record<string, unknown> => {
  if (!existsSync(filePath)) return emptyRecord();
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (isPlainObject(parsed)) return Object.assign(emptyRecord(), parsed);
  } catch {
    // 아래에서 옮긴다
  }
  renameSync(
    filePath,
    filePath.replace(/\.json$/, "") + `.corrupt-${Date.now()}.json`,
  );
  return emptyRecord();
};

/** JSON 파일 하나에 설정을 두는 저장소. electron-store와 같은 모양으로 쓴다 */
export function createJsonStore<T extends StoreShape>(options: {
  filePath: string;
  defaults: T;
}): KeyValueStore<T> {
  const { filePath, defaults } = options;
  const saved = readSaved(filePath);
  const listeners = new Map<
    string,
    Set<(next?: unknown, previous?: unknown) => void>
  >();

  const valueOf = (key: string): unknown =>
    Object.hasOwn(saved, key)
      ? saved[key]
      : Object.hasOwn(defaults, key)
        ? (defaults as Record<string, unknown>)[key]
        : undefined;

  const snapshot = () =>
    Object.assign(emptyRecord(), defaults, saved) as Record<string, unknown>;

  const write = () => {
    mkdirSync(dirname(filePath), { recursive: true });
    // 쓰는 도중 끊겨도 기존 파일이 남도록 옆에 쓰고 이름을 바꾼다
    const temporary = `${filePath}.tmp`;
    writeFileSync(temporary, JSON.stringify(snapshot(), null, "\t"));
    renameSync(temporary, filePath);
  };

  const change = (key: string, apply: () => void) => {
    const previous = valueOf(key);
    apply();
    const next = valueOf(key);
    write();
    if (isDeepStrictEqual(previous, next)) return;
    for (const listener of listeners.get(key) ?? []) listener(next, previous);
  };

  return {
    get store() {
      return structuredClone(snapshot()) as T;
    },
    path: filePath,
    get: ((key: string, fallback?: unknown) =>
      valueOf(key) ?? fallback) as KeyValueStore<T>["get"],
    set: (key, value) =>
      change(key as string, () => {
        if (value === undefined) delete saved[key as string];
        else saved[key as string] = value;
      }),
    delete: (key) =>
      change(key as string, () => {
        delete saved[key as string];
      }),
    onDidChange: (key, callback) => {
      const name = key as string;
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set);
      const listener = callback as (next?: unknown, previous?: unknown) => void;
      set.add(listener);
      return () => set.delete(listener);
    },
  };
}
