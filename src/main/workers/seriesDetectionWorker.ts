import log from "electron-log";
import knex from "knex";
import { parentPort } from "worker_threads";
import {
  assignNewBooks,
  rebuildAutoSeries,
} from "../services/seriesAssignment/assignment.js";
import type {
  SeriesWorkerMessage,
  SeriesWorkerReply,
} from "../services/seriesAssignment/runner.js";

parentPort?.on(
  "message",
  async ({ dbPath, job, options }: SeriesWorkerMessage) => {
    const db = knex({
      client: "better-sqlite3",
      connection: { filename: dbPath },
      useNullAsDefault: true,
    });

    let reply: SeriesWorkerReply;
    try {
      const data =
        job.type === "rebuild"
          ? await rebuildAutoSeries(db, options)
          : await assignNewBooks(db, job.bookIds, options);
      reply = { success: true, data };
    } catch (error) {
      log.error("[Worker] 시리즈 작업 실패:", error);
      reply = { success: false, error: (error as Error).message };
    }
    // 답을 받으면 워커가 종료되므로 연결을 먼저 닫는다
    await db.destroy();
    parentPort?.postMessage(reply);
  },
);
