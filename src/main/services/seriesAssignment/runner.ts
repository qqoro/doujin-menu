import { log, platform } from "../../platform/index.js";
import { fileURLToPath } from "url";
import { Worker } from "worker_threads";
import type { SeriesRange } from "../../../types/ipc.js";
import { store } from "../../handlers/configHandler.js";
import { broadcast } from "../../utils/broadcast.js";
import type { GroupingOptions } from "../seriesDetection/seriesGrouping.js";
import type { AssignmentResult } from "./assignment.js";

export type SeriesJob =
  { type: "rebuild" } | { type: "assign"; bookIds: number[] };

export interface SeriesWorkerMessage {
  dbPath: string;
  job: SeriesJob;
  options: GroupingOptions;
}

export type SeriesWorkerReply =
  { success: true; data: AssignmentResult } | { success: false; error: string };

export interface SeriesSettings {
  range: SeriesRange;
  minBooks: number;
}

const groupingOptions = (
  override?: Partial<SeriesSettings>,
): GroupingOptions => {
  // 신뢰도 슬라이더를 쓰던 버전에서 저장한 값에는 range가 없다
  const saved: Partial<SeriesSettings> = store.get(
    "seriesDetectionSettings",
    {} as SeriesSettings,
  );
  return {
    range: override?.range ?? saved.range ?? "wide",
    minBooks: override?.minBooks ?? saved.minBooks ?? 2,
    preferKorean: store.get("prioritizeKoreanTitles", false),
  };
};

const runInWorker = (message: SeriesWorkerMessage) =>
  new Promise<AssignmentResult>((resolve, reject) => {
    const worker = new Worker(
      fileURLToPath(
        new URL("../../workers/seriesDetectionWorker.js", import.meta.url),
      ),
    );
    worker.on("message", (reply: SeriesWorkerReply) => {
      void worker.terminate();
      if (reply.success) resolve(reply.data);
      else {
        log.error("[Worker] 시리즈 작업 실패:", reply.error);
        reject(new Error(reply.error));
      }
    });
    worker.on("error", reject);
    worker.on("exit", (code) => {
      if (code !== 0) reject(new Error(`시리즈 워커가 ${code}로 종료됨`));
    });
    worker.postMessage(message);
  });

// 두 작업이 겹치면 한쪽이 지운 시리즈에 다른 쪽이 책을 넣게 되므로 차례로 돌린다
let queue: Promise<unknown> = Promise.resolve();

/** 시리즈 작업을 워커에서 돌리고, 바뀐 것이 있으면 열려 있는 화면에 알린다 */
export function runSeriesJob(
  job: SeriesJob,
  override?: Partial<SeriesSettings>,
): Promise<AssignmentResult> {
  const run = queue.then(async () => {
    const dbPath =
      process.env.NODE_ENV === "development"
        ? "./dev.sqlite3"
        : platform().paths.userData + "/database.db";
    const result = await runInWorker({
      dbPath,
      job,
      options: groupingOptions(override),
    });
    if (result.created + result.updated + result.removed > 0) {
      broadcast("series-collections-updated");
    }
    return result;
  });
  queue = run.catch(() => {});
  return run;
}
