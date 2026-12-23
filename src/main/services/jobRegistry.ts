import type {
  JobFinishedEvent,
  JobKind,
  JobResults,
  JobStates,
  JobStatus,
} from "../../types/ipc.js";
import { log } from "../platform/index.js";
import { broadcast } from "../utils/broadcast.js";

/**
 * 백그라운드 작업 상태 저장소.
 *
 * 진행 상태를 화면만 들고 있으면 새로고침하거나 다른 기기로 접속했을 때 돌고 있는
 * 작업이 보이지 않고, 버튼이 다시 살아나 같은 작업이 겹쳐 돈다. 그래서 메인이
 * 들고 있고, 화면은 get-job-status로 받아 온 뒤 job-status-changed로 갱신한다.
 *
 * 종류마다 한 번에 하나만 돈다. 종류가 다르면 서로 막지 않는다.
 */

const BROADCAST_INTERVAL = 100;

const status: JobStatus = { scan: null, infoGeneration: null, coverHash: null };

let lastBroadcastTime = 0;
let pendingBroadcast: ReturnType<typeof setTimeout> | null = null;

function broadcastNow() {
  if (pendingBroadcast !== null) {
    clearTimeout(pendingBroadcast);
    pendingBroadcast = null;
  }
  lastBroadcastTime = Date.now();
  broadcast("job-status-changed", getJobStatus());
}

// 간격 안에 들어온 갱신은 버리지 않고 간격이 끝날 때 한 번 보낸다.
// 버리면 갱신이 뜸한 단계에서 화면이 한 칸 전 숫자에 멈춰 있는다
function broadcastThrottled() {
  if (pendingBroadcast !== null) return;
  const wait = BROADCAST_INTERVAL - (Date.now() - lastBroadcastTime);
  if (wait <= 0) {
    broadcastNow();
    return;
  }
  pendingBroadcast = setTimeout(broadcastNow, wait);
  pendingBroadcast.unref?.();
}

export function getJobStatus(): JobStatus {
  return { ...status };
}

export function isJobRunning(kind: JobKind): boolean {
  return status[kind] !== null;
}

export interface JobContext<K extends JobKind> {
  /** 시작·단계 전환처럼 놓치면 안 되는 갱신은 immediate로 보낸다 */
  update(patch: Partial<JobStates[K]>, options?: { immediate?: boolean }): void;
}

export type JobStart =
  { started: true; done: Promise<void> } | { started: false; reason: "busy" };

/**
 * 작업을 시작한다. 끝나기를 기다리지 않고 바로 돌아온다.
 *
 * 오래 걸리는 invoke는 화면이 새로고침되면 응답받을 곳이 사라지므로 결과는
 * job-finished로 알린다. done은 테스트와 내부 호출자가 완료를 기다릴 때 쓴다.
 */
export function startJob<K extends JobKind>(
  kind: K,
  initial: JobStates[K],
  run: (ctx: JobContext<K>) => Promise<JobResults[K]>,
): JobStart {
  if (isJobRunning(kind)) return { started: false, reason: "busy" };

  const slots = status as { [P in JobKind]: JobStates[P] | null };
  slots[kind] = initial;
  broadcastNow();

  const ctx: JobContext<K> = {
    update(patch, options) {
      const current = slots[kind];
      if (current === null) return;
      slots[kind] = { ...current, ...patch };
      if (options?.immediate) broadcastNow();
      else broadcastThrottled();
    },
  };

  const done = (async () => {
    let finished: JobFinishedEvent;
    try {
      const result = await run(ctx);
      finished = { kind, ok: true, result } as JobFinishedEvent;
    } catch (error) {
      log.error(`[Job] ${kind} 작업 실패:`, error);
      finished = {
        kind,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      } as JobFinishedEvent;
    }
    slots[kind] = null;
    broadcastNow();
    broadcast("job-finished", finished);
  })();

  return { started: true, done };
}

export function resetJobRegistryForTest(): void {
  status.scan = null;
  status.infoGeneration = null;
  status.coverHash = null;
  if (pendingBroadcast !== null) clearTimeout(pendingBroadcast);
  pendingBroadcast = null;
  lastBroadcastTime = 0;
}
