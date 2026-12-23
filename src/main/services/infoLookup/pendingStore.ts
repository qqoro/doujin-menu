import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import path from "path";
import type { InfoLookupCandidate } from "../../../types/ipc.js";
import { platform } from "../../platform/index.js";

export interface PendingLookup {
  /** DB에 저장된 책 경로 */
  path: string;
  candidates: InfoLookupCandidate[];
}

interface Stored {
  pending: PendingLookup[];
  /** 후보 중에 없다고 답한 책. 다시 찾아도 목록에 올리지 않는다 */
  dismissed: string[];
}

/**
 * 확정하지 못한 책과 그 후보.
 *
 * 다시 만들려면 라이브러리 전체를 히토미에 물어야 해서(수천 권에 수십 분)
 * 파일로 남긴다. 고르는 일은 며칠에 걸쳐 조금씩 하게 된다.
 */
let cache: Stored | null = null;

const filePath = () =>
  path.join(platform().paths.userData, "info-lookup-pending.json");

const load = (): Stored => {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(readFileSync(filePath(), "utf8")) as Stored;
    cache = {
      pending: Array.isArray(parsed.pending) ? parsed.pending : [],
      dismissed: Array.isArray(parsed.dismissed) ? parsed.dismissed : [],
    };
  } catch {
    cache = { pending: [], dismissed: [] };
  }
  return cache;
};

const save = (next: Stored) => {
  cache = next;
  const target = filePath();
  mkdirSync(path.dirname(target), { recursive: true });
  // 쓰는 도중 끊겨도 기존 파일이 남도록 옆에 쓰고 이름을 바꾼다
  const temporary = `${target}.tmp`;
  writeFileSync(temporary, JSON.stringify(next));
  renameSync(temporary, target);
};

export const listPendingLookups = (): PendingLookup[] => load().pending;

export const findPendingLookup = (bookPath: string) =>
  load().pending.find((entry) => entry.path === bookPath);

/** 일괄 생성이 끝났을 때 목록을 그 결과로 바꾼다 */
export const replacePendingLookups = (entries: PendingLookup[]) => {
  const { dismissed } = load();
  const skip = new Set(dismissed);
  save({
    pending: entries.filter((entry) => !skip.has(entry.path)),
    dismissed,
  });
};

export const removePendingLookup = (bookPath: string, dismiss = false) => {
  const { pending, dismissed } = load();
  save({
    pending: pending.filter((entry) => entry.path !== bookPath),
    dismissed:
      dismiss && !dismissed.includes(bookPath)
        ? [...dismissed, bookPath]
        : dismissed,
  });
};

export const resetPendingLookupsForTest = () => {
  cache = null;
};
