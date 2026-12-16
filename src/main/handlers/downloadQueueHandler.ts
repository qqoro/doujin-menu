import { ipcMain } from "electron";
import fs from "fs/promises";
import path from "path";
import type {
  DownloadQueueItem,
  DownloadQueueStatus,
  IpcChannels,
} from "../../types/ipc.js";
import db from "../db/index.js";
import { console } from "../main.js";
import { broadcast } from "../utils/broadcast.js";
import { hitomi } from "../services/hitomi/client.js";
import { toDownloadNameSource } from "../services/hitomi/gallery.js";
import {
  buildEhDownloadPath,
  downloadEhGallery,
  EH_COOKIE_EXPIRED_MESSAGE,
  type EhDownloadResult,
} from "../services/ehentai/download.js";
import {
  isEhWaiting,
  restoreEhWait,
  setEhWaitResumeListener,
} from "../services/ehentai/ehWait.js";
import { fetchEhGalleryDto } from "../services/ehentai/gdata.js";
import { getEhClient } from "../services/ehentai/session.js";
import {
  getEhToken,
  parseEhSourceKey,
  toEhSourceKey,
} from "../services/ehentai/tokens.js";
import { buildGalleryDownloadPath } from "../utils/index.js";
import { store as configStore } from "./configHandler.js";
import { handleDownloadGallery } from "./downloaderHandler.js";

// 다운로드 큐 처리 상태
let isProcessingQueue = false;
let currentDownloadId: number | null = null;
let shouldCancelCurrentDownload = false; // 현재 다운로드 취소 플래그

const EHENTAI = "ehentai";

/** EX가 쉬는 중이면 EX 행은 대기 상태 그대로 두고 건너뛴다 */
const pendingRows = () => {
  const query = db<DownloadQueueItem>("DownloadQueue").where(
    "status",
    "pending",
  );
  return isEhWaiting() ? query.whereNot("source", EHENTAI) : query;
};

/** 큐 행의 다운로드 폴더. 받는 쪽과 같은 함수로 계산해야 지울 때 엇갈리지 않는다 */
const resolveGalleryDownloadPath = async (
  item: DownloadQueueItem,
): Promise<string> => {
  if (item.source === EHENTAI) {
    const key = parseEhSourceKey(item.source_key);
    if (!key)
      throw new Error(
        `ExHentai 항목 키가 올바르지 않습니다: ${item.source_key}`,
      );
    const dto = await fetchEhGalleryDto(getEhClient(), key.gid, key.token);
    return buildEhDownloadPath(item.download_path, dto);
  }

  const gallery = await hitomi.galleries.retrieve(Number(item.source_key));
  const downloadPattern = configStore.get(
    "downloadPattern",
    "[%artist%] %title% (%id%)",
  ) as string;
  const capitalizeNames = configStore.get("capitalizeNames", false) as boolean;
  return buildGalleryDownloadPath(
    item.download_path,
    toDownloadNameSource(gallery),
    downloadPattern,
    { capitalizeNames },
  );
};

/** 행의 소스에 맞는 다운로드를 돌린다 */
const downloadQueueItem = async (
  item: DownloadQueueItem,
): Promise<EhDownloadResult> => {
  const shouldCancel = () => shouldCancelCurrentDownload;

  if (item.source === EHENTAI) {
    const key = parseEhSourceKey(item.source_key);
    if (!key) {
      return {
        success: false,
        error: `ExHentai 항목 키가 올바르지 않습니다: ${item.source_key}`,
      };
    }
    return downloadEhGallery({
      gid: key.gid,
      token: key.token,
      downloadPath: item.download_path,
      queueId: item.id,
      shouldCancel,
    });
  }

  return handleDownloadGallery({
    galleryId: Number(item.source_key),
    downloadPath: item.download_path,
    queueId: item.id,
    shouldCancel,
  });
};

/** 쿠키가 만료되면 남은 EX 항목도 같은 이유로 멈춘다. 자동으로 다시 시도하지 않는다 */
const failPendingEhItems = async (message: string) => {
  await db("DownloadQueue")
    .where({ status: "pending", source: EHENTAI })
    .update({ status: "failed", error_message: message });
};

/**
 * 삭제된 폴더의 부모를 루트 방향으로 거슬러 올라가며 완전히 빈 폴더만 제거합니다.
 * 중첩 패턴(예: "%groups%\\[%artist%] %title%")을 쓰면 작가 폴더가 빈 껍데기로
 * 남을 수 있어 정리합니다.
 * 내용물이 하나라도 있으면 즉시 중단하며, 다운로드 루트 자체는 삭제하지 않습니다.
 */
const removeEmptyParents = async (startPath: string, rootPath: string) => {
  const root = path.resolve(rootPath);
  let current = path.dirname(path.resolve(startPath));

  // 루트에 도달하거나 루트 밖으로 벗어나면 중단합니다.
  while (current !== root && current.startsWith(root + path.sep)) {
    try {
      const entries = await fs.readdir(current);
      // 다른 책이 남아있으면 보존합니다.
      if (entries.length > 0) {
        break;
      }
      await fs.rmdir(current);
    } catch {
      // 이미 없거나 권한 문제면 무시합니다.
      break;
    }
    current = path.dirname(current);
  }
};

/**
 * 다운로드 큐 전체 목록 조회
 */
export const handleGetDownloadQueue = async () => {
  try {
    const queue = await db<DownloadQueueItem>("DownloadQueue")
      .select("*")
      .orderBy("priority", "desc")
      .orderBy("added_at", "asc");

    return { success: true, data: queue };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Error getting download queue:", error);
    return { success: false, error: message };
  }
};

/**
 * 다운로드 큐에 항목 추가
 */
export const handleAddToDownloadQueue = async (
  params: IpcChannels["add-to-download-queue"]["request"],
) => {
  try {
    const source = params.source ?? "hitomi";
    let sourceKey = params.sourceKey ?? String(params.galleryId);

    if (source === EHENTAI) {
      const token =
        params.galleryId !== undefined ? getEhToken(params.galleryId) : null;
      const key =
        params.sourceKey ??
        (token && params.galleryId !== undefined
          ? toEhSourceKey(params.galleryId, token)
          : null);
      if (!key || !parseEhSourceKey(key)) {
        return {
          success: false,
          error: "ExHentai 갤러리 토큰을 찾지 못했습니다. 다시 검색해 주세요.",
        };
      }
      sourceKey = key;
    }

    const existing = await db("DownloadQueue")
      .where({ source, source_key: sourceKey })
      .first();

    // 완료 행은 책을 지워도 남는 기록이라 다시 받기를 막으면 안 된다.
    // 그 외 상태는 같은 폴더에 두 작업이 동시에 쓰게 되므로 거부한다
    if (existing && existing.status !== "completed") {
      return {
        success: false,
        error: "이미 다운로드 큐에 존재합니다.",
      };
    }

    const fields = {
      gallery_id: params.galleryId ?? null,
      gallery_title: params.galleryTitle,
      gallery_artist: params.galleryArtist,
      thumbnail_url: params.thumbnailUrl,
      download_path: params.downloadPath,
      status: "pending",
      progress: 0,
      total_files: 0,
      downloaded_files: 0,
      download_speed: 0,
      priority: 0,
      added_at: new Date().toISOString(),
    };

    let id: number;
    if (existing) {
      id = existing.id;
      await db("DownloadQueue")
        .where("id", id)
        .update({
          ...fields,
          error_message: null,
          started_at: null,
          completed_at: null,
        });
    } else {
      [id] = await db("DownloadQueue").insert({
        source,
        source_key: sourceKey,
        ...fields,
      });
    }

    const newItem = await db<DownloadQueueItem>("DownloadQueue")
      .where("id", id)
      .first();

    // 큐 처리 시작 (현재 처리 중이 아니면)
    if (!isProcessingQueue) {
      processDownloadQueue();
    }

    // 모든 렌더러에 큐 업데이트 알림
    broadcastQueueUpdate();

    return { success: true, data: newItem };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Error adding to download queue:", error);
    return { success: false, error: message };
  }
};

/**
 * 다운로드 큐에서 항목 제거
 */
export const handleRemoveFromDownloadQueue = async (queueId: number) => {
  try {
    const item = await db("DownloadQueue").where("id", queueId).first();

    if (!item) {
      return { success: false, error: "큐 항목을 찾을 수 없습니다." };
    }

    // 현재 다운로드 중인 항목은 삭제 불가
    if (item.status === "downloading") {
      return {
        success: false,
        error: "다운로드 중인 항목은 삭제할 수 없습니다. 먼저 일시정지하세요.",
      };
    }

    // 완료되지 않은 항목만 파일 삭제
    const shouldDeleteFiles = item.status !== "completed";

    if (shouldDeleteFiles && item.download_path) {
      try {
        const galleryDownloadPath = await resolveGalleryDownloadPath(item);

        if (galleryDownloadPath) {
          // 폴더 삭제
          try {
            await fs.rm(galleryDownloadPath, { recursive: true, force: true });
          } catch (deleteError) {
            console.warn(`[DownloadQueue] 파일 삭제 실패 (무시):`, deleteError);
          }

          // 압축 파일도 삭제 시도
          const compressFormat = configStore.get(
            "compressFormat",
            "cbz",
          ) as string;
          const archiveFilePath = `${galleryDownloadPath}.${compressFormat}`;
          try {
            await fs.unlink(archiveFilePath);
          } catch {
            // 압축 파일이 없으면 무시
          }

          // 폴더와 압축 파일을 모두 지운 뒤 빈 부모 폴더를 정리합니다.
          await removeEmptyParents(galleryDownloadPath, item.download_path);
        }
      } catch (error) {
        console.warn(`[DownloadQueue] 파일 삭제 중 오류 (계속 진행):`, error);
      }
    }

    await db("DownloadQueue").where("id", queueId).delete();

    broadcastQueueUpdate();

    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Error removing from download queue:", error);
    return { success: false, error: message };
  }
};

/**
 * 다운로드 일시정지
 */
export const handlePauseDownload = async (queueId: number) => {
  try {
    const item = await db("DownloadQueue").where("id", queueId).first();

    if (!item) {
      return { success: false, error: "큐 항목을 찾을 수 없습니다." };
    }

    if (item.status !== "downloading") {
      return {
        success: false,
        error: "다운로드 중인 항목만 일시정지할 수 있습니다.",
      };
    }

    // 현재 다운로드 중인 항목이면 취소 플래그 설정
    if (currentDownloadId === queueId) {
      shouldCancelCurrentDownload = true;

      // 취소 플래그를 설정했지만, 실제 다운로드가 멈출 때까지는
      // DB 상태를 즉시 변경하지 않습니다.
      // processDownloadQueue에서 취소를 감지하고 paused로 변경합니다.
    } else {
      // 현재 다운로드 중이 아닌 경우 (이론상 발생하지 않아야 함)
      await db("DownloadQueue").where("id", queueId).update({
        status: "paused",
      });
      broadcastQueueUpdate();
    }

    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Error pausing download:", error);
    return { success: false, error: message };
  }
};

/**
 * 다운로드 재개
 */
export const handleResumeDownload = async (queueId: number) => {
  try {
    const item = await db("DownloadQueue").where("id", queueId).first();

    if (!item) {
      return { success: false, error: "큐 항목을 찾을 수 없습니다." };
    }

    if (item.status !== "paused") {
      return {
        success: false,
        error: "일시정지된 항목만 재개할 수 있습니다.",
      };
    }

    await db("DownloadQueue").where("id", queueId).update({
      status: "pending",
    });

    broadcastQueueUpdate();

    // 큐 처리 시작
    if (!isProcessingQueue) {
      processDownloadQueue();
    }

    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Error resuming download:", error);
    return { success: false, error: message };
  }
};

/**
 * 다운로드 재시도
 */
export const handleRetryDownload = async (queueId: number) => {
  try {
    const item = await db("DownloadQueue").where("id", queueId).first();

    if (!item) {
      return { success: false, error: "큐 항목을 찾을 수 없습니다." };
    }

    if (item.status !== "failed") {
      return {
        success: false,
        error: "실패한 항목만 재시도할 수 있습니다.",
      };
    }

    await db("DownloadQueue").where("id", queueId).update({
      status: "pending",
      progress: 0,
      downloaded_files: 0,
      error_message: null,
    });

    broadcastQueueUpdate();

    // 큐 처리 시작
    if (!isProcessingQueue) {
      processDownloadQueue();
    }

    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Error retrying download:", error);
    return { success: false, error: message };
  }
};

/**
 * 완료된 다운로드 모두 제거
 */
export const handleClearCompletedDownloads = async () => {
  try {
    await db("DownloadQueue").where("status", "completed").delete();

    broadcastQueueUpdate();

    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Error clearing completed downloads:", error);
    return { success: false, error: message };
  }
};

/**
 * 다운로드 큐 상태 업데이트 (내부 함수)
 */
export const updateQueueItemStatus = async (
  queueId: number,
  status: DownloadQueueStatus,
  data?: {
    progress?: number;
    totalFiles?: number;
    downloadedFiles?: number;
    downloadSpeed?: number;
    errorMessage?: string;
  },
) => {
  try {
    const updateData: Partial<DownloadQueueItem> = { status };

    if (data?.progress !== undefined) updateData.progress = data.progress;
    if (data?.totalFiles !== undefined)
      updateData.total_files = data.totalFiles;
    if (data?.downloadedFiles !== undefined)
      updateData.downloaded_files = data.downloadedFiles;
    if (data?.downloadSpeed !== undefined)
      updateData.download_speed = data.downloadSpeed;
    if (data?.errorMessage !== undefined)
      updateData.error_message = data.errorMessage;

    if (status === "downloading" && !updateData.started_at) {
      updateData.started_at = new Date().toISOString();
    }

    if (status === "completed") {
      updateData.completed_at = new Date().toISOString();
      updateData.progress = 100;
    }

    await db("DownloadQueue").where("id", queueId).update(updateData);

    broadcastQueueUpdate();
  } catch (error) {
    console.error("Error updating queue item status:", error);
  }
};

/**
 * 다운로드 큐 처리 루프
 */
async function processDownloadQueue() {
  if (isProcessingQueue) {
    return;
  }

  isProcessingQueue = true;

  try {
    while (true) {
      // pending 상태인 다음 항목 가져오기
      const nextItem = await pendingRows()
        .orderBy("priority", "desc")
        .orderBy("added_at", "asc")
        .first();

      if (!nextItem) {
        // 더 이상 대기 중인 항목이 없음
        break;
      }

      currentDownloadId = nextItem.id;
      shouldCancelCurrentDownload = false; // 취소 플래그 초기화

      // 다운로드 시작
      await updateQueueItemStatus(nextItem.id, "downloading");

      try {
        const result = await downloadQueueItem(nextItem);

        // 성공을 먼저 본다. 마지막 장이나 압축 중에 누른 일시정지는 다운로드를
        // 멈추지 못하므로, 플래그만 보고 paused로 적으면 끝난 책이 미완료로 남아
        // 큐에서 뺄 때 파일까지 지워진다
        if (result.success) {
          await updateQueueItemStatus(nextItem.id, "completed");
        } else if (result.waiting) {
          // 진행률은 그대로 두고 대기로 돌린다. EX 쉬는 중이 끝나면 이어받는다
          await updateQueueItemStatus(nextItem.id, "pending");
        } else if (result.stopAllEh) {
          await updateQueueItemStatus(nextItem.id, "failed", {
            errorMessage: result.error,
          });
          await failPendingEhItems(result.error ?? EH_COOKIE_EXPIRED_MESSAGE);
          broadcastQueueUpdate();
        } else if (shouldCancelCurrentDownload || result.paused) {
          await updateQueueItemStatus(nextItem.id, "paused");
        } else {
          await updateQueueItemStatus(nextItem.id, "failed", {
            errorMessage: result.error || "다운로드 실패",
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        // 취소에 의한 에러가 아닌 경우만 실패로 처리
        if (!shouldCancelCurrentDownload) {
          await updateQueueItemStatus(nextItem.id, "failed", {
            errorMessage: message,
          });
        } else {
          // 취소된 경우 paused로 처리
          await updateQueueItemStatus(nextItem.id, "paused");
        }
      }

      currentDownloadId = null;
      shouldCancelCurrentDownload = false;

      // 잠시 대기 (다음 다운로드 전)
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    // 큐의 모든 작업이 완료됨 - 시리즈 감지는 main.ts에서 UI 로드 후 실행
  } catch (error) {
    // 큐 처리 루프 자체에서 예외 발생 (DB 연결 실패, 치명적 에러 등)
    console.error("[DownloadQueue] 큐 처리 중 치명적 에러 발생:", error);

    // 현재 다운로드 중이던 항목이 있으면 pending으로 되돌림
    if (currentDownloadId !== null) {
      try {
        await updateQueueItemStatus(currentDownloadId, "pending");
      } catch (updateError) {
        console.error(`[DownloadQueue] 항목 상태 복구 실패:`, updateError);
      }
    }
  } finally {
    isProcessingQueue = false;
    currentDownloadId = null;
    shouldCancelCurrentDownload = false;

    // 에러 발생 후 대기 중인 항목이 있는지 확인하고 자동 재시작.
    // 쉬는 중인 EX 행까지 세면 5초마다 헛바퀴를 돈다. 그 행은 대기가 풀릴 때 다시 돈다
    try {
      const hasPending = await pendingRows().first();

      if (hasPending) {
        // 5초 후 재시작
        setTimeout(() => {
          processDownloadQueue();
        }, 5000);
      }
    } catch (error) {
      console.error("[DownloadQueue] 대기 항목 확인 실패:", error);
    }
  }
}

/** 처리 중이 아니면 큐를 다시 돌린다 */
export function kickDownloadQueue() {
  if (!isProcessingQueue) processDownloadQueue();
}

/**
 * 모든 렌더러에 큐 업데이트 브로드캐스트
 */
function broadcastQueueUpdate() {
  broadcast("download-queue-updated");
}

/**
 * 앱 시작 시 미완료 다운로드 복구
 */
export async function initializeDownloadQueue() {
  try {
    // downloading 상태인 항목만 pending으로 변경 (앱이 종료되었을 때)
    // paused 상태는 그대로 유지
    await db("DownloadQueue")
      .where("status", "downloading")
      .update({ status: "pending" });

    // 지난 실행에서 들어간 EX 쉬는 중을 되살린다. 이미 지났으면 바로 풀린다
    setEhWaitResumeListener(kickDownloadQueue);
    restoreEhWait();

    // 큐 처리 시작
    processDownloadQueue();
  } catch (error) {
    console.error("Error initializing download queue:", error);
  }
}

/**
 * 다운로드 큐 핸들러 등록
 */
export function registerDownloadQueueHandlers() {
  ipcMain.handle("get-download-queue", handleGetDownloadQueue);
  ipcMain.handle("add-to-download-queue", (_event, params) =>
    handleAddToDownloadQueue(params),
  );
  ipcMain.handle("remove-from-download-queue", (_event, queueId) =>
    handleRemoveFromDownloadQueue(queueId),
  );
  ipcMain.handle("pause-download", (_event, queueId) =>
    handlePauseDownload(queueId),
  );
  ipcMain.handle("resume-download", (_event, queueId) =>
    handleResumeDownload(queueId),
  );
  ipcMain.handle("retry-download", (_event, queueId) =>
    handleRetryDownload(queueId),
  );
  ipcMain.handle("clear-completed-downloads", handleClearCompletedDownloads);
}
