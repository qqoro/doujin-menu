/**
 * 갤러리별 다운로드 상태. 다운로더 카드와 책 정보 창의 연관 작품이 같은 값을 본다.
 * DOM도 IPC도 모르는 순수 함수다.
 */

import type { DownloadQueueItem } from "@/../types/ipc";

export interface GalleryDownloadStatus {
  status: string;
  progress?: number;
  error?: string;
}

export type GalleryDownloadStatuses = Record<number, GalleryDownloadStatus>;

/** 보유 여부 조회의 쿼리 키 접두사. 키 전체를 무효화할 때 쓴다 */
export const BOOK_OWNERSHIP_KEY = "downloader-book-exists";

/**
 * 큐 상태를 갤러리별 상태에 반영한다. `statuses`를 제자리에서 고친다.
 *
 * 완료 행은 반영하지 않는다 — 보유 여부는 Book만 근거로 삼는다. 반대로 이미
 * `completed`인 상태는 큐에 없어도 남긴다. 방금 끝나 책 조회를 기다리는 값이라
 * 여기서 지우면 그 사이 카드가 "다운로드"로 되돌아간다.
 */
export const syncStatusesFromQueue = (
  statuses: GalleryDownloadStatuses,
  queue: readonly DownloadQueueItem[],
): void => {
  const activeQueue = queue.filter((item) => item.status !== "completed");
  const queueGalleryIds = new Set(activeQueue.map((item) => item.gallery_id));

  for (const key of Object.keys(statuses)) {
    const galleryId = Number(key);
    if (
      !queueGalleryIds.has(galleryId) &&
      statuses[galleryId]?.status !== "completed"
    ) {
      delete statuses[galleryId];
    }
  }

  for (const item of activeQueue) {
    if (item.gallery_id === null) continue;
    statuses[item.gallery_id] = {
      status: item.status === "downloading" ? "progress" : item.status,
      progress: item.progress,
      error: item.error_message,
    };
  }
};

/** 책의 hitomi_id를 갤러리 id로. info.txt 없이 스캔된 책은 비어 있어 null이다 */
export const toGalleryId = (
  hitomiId: string | null | undefined,
): number | null => {
  if (!hitomiId) return null;
  const id = Number(hitomiId);
  return Number.isInteger(id) && id > 0 ? id : null;
};
