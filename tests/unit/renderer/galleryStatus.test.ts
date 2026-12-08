import { describe, expect, it } from "vitest";
import type { DownloadQueueItem } from "../../../src/types/ipc";
import {
  syncStatusesFromQueue,
  toGalleryId,
  type GalleryDownloadStatuses,
} from "../../../src/renderer/lib/galleryStatus";

const queueItem = (
  overrides: Partial<DownloadQueueItem> & { gallery_id: number | null },
): DownloadQueueItem => ({
  id: 1,
  source: "hitomi",
  source_key: String(overrides.gallery_id ?? ""),
  gallery_title: "제목",
  download_path: "D:/dl",
  status: "pending",
  progress: 0,
  total_files: 0,
  downloaded_files: 0,
  download_speed: 0,
  added_at: "2026-01-01",
  priority: 0,
  ...overrides,
});

describe("syncStatusesFromQueue", () => {
  it("큐의 downloading은 progress로 옮긴다", () => {
    const statuses: GalleryDownloadStatuses = {};

    syncStatusesFromQueue(statuses, [
      queueItem({ gallery_id: 10, status: "downloading", progress: 40 }),
    ]);

    expect(statuses[10]).toEqual({
      status: "progress",
      progress: 40,
      error: undefined,
    });
  });

  it("대기·실패·일시정지는 큐 상태 그대로 둔다", () => {
    const statuses: GalleryDownloadStatuses = {};

    syncStatusesFromQueue(statuses, [
      queueItem({ id: 1, gallery_id: 10, status: "pending" }),
      queueItem({
        id: 2,
        gallery_id: 11,
        status: "failed",
        error_message: "404",
      }),
      queueItem({ id: 3, gallery_id: 12, status: "paused", progress: 70 }),
    ]);

    expect(statuses[10].status).toBe("pending");
    expect(statuses[11]).toMatchObject({ status: "failed", error: "404" });
    expect(statuses[12]).toMatchObject({ status: "paused", progress: 70 });
  });

  it("큐에서 빠진 갤러리의 상태는 지운다", () => {
    const statuses: GalleryDownloadStatuses = {
      10: { status: "progress", progress: 30 },
    };

    syncStatusesFromQueue(statuses, []);

    expect(statuses).toEqual({});
  });

  it("큐의 완료 행은 상태로 만들지 않는다", () => {
    const statuses: GalleryDownloadStatuses = {};

    syncStatusesFromQueue(statuses, [
      queueItem({ gallery_id: 10, status: "completed", progress: 100 }),
    ]);

    expect(statuses).toEqual({});
  });

  it("방금 끝난 completed 상태는 큐에 없어도 남긴다", () => {
    const statuses: GalleryDownloadStatuses = {
      10: { status: "completed" },
    };

    syncStatusesFromQueue(statuses, [
      queueItem({ gallery_id: 10, status: "completed", progress: 100 }),
    ]);

    expect(statuses[10]).toEqual({ status: "completed" });
  });

  it("gallery_id가 없는 행은 건너뛴다", () => {
    const statuses: GalleryDownloadStatuses = {};

    syncStatusesFromQueue(statuses, [
      queueItem({ gallery_id: null, status: "downloading" }),
    ]);

    expect(statuses).toEqual({});
  });
});

describe("toGalleryId", () => {
  it("숫자 문자열은 갤러리 id가 된다", () => {
    expect(toGalleryId("3123456")).toBe(3123456);
  });

  it("비었거나 숫자가 아니면 null이다", () => {
    expect(toGalleryId(undefined)).toBeNull();
    expect(toGalleryId(null)).toBeNull();
    expect(toGalleryId("")).toBeNull();
    expect(toGalleryId("abc")).toBeNull();
    expect(toGalleryId("0")).toBeNull();
    expect(toGalleryId("12.5")).toBeNull();
  });
});
