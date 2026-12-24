import type { ScanJobResult, ScanJobState } from "../../../types/ipc.js";
import db from "../../db/index.js";
import { log } from "../../platform/index.js";
import { broadcast } from "../../utils/broadcast.js";
import { whereUnderPath } from "../../utils/libraryPath.js";
import { fillMissingFingerprints } from "../bookFingerprint/backfill.js";
import { isJobRunning, startJob, type JobContext } from "../jobRegistry.js";
import { scanDirectory } from "./libraryScan.js";

interface QueuedFolder {
  path: string;
  force: boolean;
}

const queue: QueuedFolder[] = [];
let current: QueuedFolder | null = null;
let finishedFolders = 0;
let activeCtx: JobContext<"scan"> | null = null;
let idle: Promise<void> = Promise.resolve();

const folderCount = () => finishedFolders + (current ? 1 : 0) + queue.length;

/**
 * 폴더들을 스캔 대기열에 넣는다. 스캔이 돌고 있으면 그 뒤에 이어 붙는다.
 *
 * 거절하지 않는 이유: 시작 자동 스캔 중에 추가한 폴더가 등록만 되고 스캔되지
 * 않은 채로 남으면 안 된다.
 */
export function requestScan(
  folders: readonly string[],
  options: { force?: boolean } = {},
): void {
  const force = options.force ?? false;
  for (const folderPath of folders) {
    const queued = queue.find((item) => item.path === folderPath);
    if (queued) {
      queued.force ||= force;
      continue;
    }
    // 지금 스캔 중인 폴더는 더 센 조건(force)으로 요청할 때만 다시 넣는다
    if (current?.path === folderPath && (current.force || !force)) continue;
    queue.push({ path: folderPath, force });
  }

  if (isJobRunning("scan")) {
    activeCtx?.update({ folderCount: folderCount() }, { immediate: true });
    return;
  }
  pump();
}

// 작업이 끝나는 틈에 들어온 요청은 대기열에만 남으므로 끝난 뒤 한 번 더 본다
function pump(): void {
  if (queue.length === 0) return;
  const started = startJob("scan", initialState(), runQueue);
  if (started.started) idle = started.done.then(pump);
}

/** 돌고 있는 스캔과 그 뒤에 줄 선 스캔이 모두 끝나면 풀린다 */
export async function whenScanIdle(): Promise<void> {
  let seen: Promise<void>;
  do {
    seen = idle;
    await seen;
  } while (seen !== idle);
}

function initialState(): ScanJobState {
  return {
    folderIndex: 1,
    folderCount: queue.length,
    folderPath: queue[0].path,
    phase: "counting",
    progress: 0,
    currentFile: null,
    processedCount: 0,
    totalCount: 0,
    addedCount: 0,
    updatedCount: 0,
    deletedCount: 0,
  };
}

async function countOfflineBooks(folderPath: string): Promise<number> {
  const row = await db("Book")
    .where(whereUnderPath("path", folderPath))
    .where("is_offline", true)
    .count("* as count")
    .first();
  return row ? Number(row.count) : 0;
}

async function runQueue(ctx: JobContext<"scan">): Promise<ScanJobResult> {
  const result: ScanJobResult = {
    processed: 0,
    added: 0,
    updated: 0,
    deleted: 0,
    offlineFolders: [],
    failedFolders: [],
  };
  finishedFolders = 0;
  activeCtx = ctx;

  try {
    while ((current = queue.shift() ?? null)) {
      const folder = current;
      let phase: ScanJobState["phase"] = "counting";
      ctx.update(
        {
          folderIndex: finishedFolders + 1,
          folderCount: folderCount(),
          folderPath: folder.path,
          phase,
          progress: 0,
          currentFile: null,
          processedCount: 0,
          totalCount: 0,
          addedCount: result.added,
          updatedCount: result.updated,
          deletedCount: result.deleted,
        },
        { immediate: true },
      );

      try {
        const scanned = await scanDirectory(folder.path, {
          force: folder.force,
          onProgress: (progress) => {
            if (progress.phase === "completed") return;
            const phaseChanged = progress.phase !== phase;
            phase = progress.phase;
            ctx.update(
              {
                phase,
                progress: progress.progress,
                currentFile: progress.currentFile,
                processedCount: progress.processedCount,
                totalCount: progress.totalCount,
                // 여러 폴더를 한 작업으로 보여 주므로 앞 폴더의 수를 더해 둔다
                addedCount: result.added + progress.addedCount,
                updatedCount: result.updated + progress.updatedCount,
                deletedCount: result.deleted + progress.deletedCount,
              },
              { immediate: phaseChanged },
            );
          },
        });
        result.processed += scanned.processed;
        result.added += scanned.added;
        result.updated += scanned.updated;
        result.deleted += scanned.deleted;
        if (scanned.offline) {
          result.offlineFolders.push({
            path: folder.path,
            offlineCount: await countOfflineBooks(folder.path),
          });
        }
      } catch (error) {
        // 한 폴더가 실패해도 나머지는 계속 스캔한다
        log.error(`[Main] ${folder.path} 폴더 스캔 오류:`, error);
        result.failedFolders.push(folder.path);
      }
      finishedFolders++;
    }
  } finally {
    current = null;
    activeCtx = null;
  }

  // 목록 화면은 이 신호로만 다시 읽는다. 표지까지 만든 뒤에 보낸다
  broadcast("books-updated");
  // 폴더 책과 예전부터 있던 책의 지문은 여기서 채운다. 스캔 결과는 기다리지 않는다
  void fillMissingFingerprints();
  return result;
}

export function resetScanJobForTest(): void {
  queue.length = 0;
  current = null;
  finishedFolders = 0;
  activeCtx = null;
  idle = Promise.resolve();
}
