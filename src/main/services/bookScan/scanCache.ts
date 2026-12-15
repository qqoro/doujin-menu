import fs from "fs/promises";
import db from "../../db/index.js";
import { isImageFile } from "../../utils/imageFiles.js";
import { whereUnderPath } from "../../utils/libraryPath.js";
import {
  fileMtimeOrNull,
  innerInfoPathFor,
  sidecarPathFor,
} from "../bookInfo/infoFile.js";

export interface ScanCacheEntry {
  file_mtime: number | null;
  file_size: number | null;
  info_mtime?: number | null;
  page_count?: number | null;
}

// ZIP/CBZ 파일의 증분 스캔 캐시 hit 여부를 판정한다.
// 저장된 mtime/size가 현재 파일의 값과 모두 같으면 true → 재스캔을 건너뛴다.
// 캐시가 없거나 아직 구축되지 않은(null) 경우엔 항상 false(처리 필요)를 반환한다.
// 옆 파일(<파일명>.info.txt)은 생기거나 지워지거나 고쳐져도 다시 읽어야 하므로
// 그 mtime(없으면 null)도 같아야 한다.
export function isZipUnchanged(
  cached: ScanCacheEntry | null | undefined,
  mtime: number,
  size: number,
  infoMtime: number | null = null,
): boolean {
  if (!cached) return false;
  if (cached.file_mtime == null || cached.file_size == null) return false;
  return (
    cached.file_mtime === mtime &&
    cached.file_size === size &&
    (cached.info_mtime ?? null) === infoMtime
  );
}

// 폴더 책의 증분 스캔 판정. 폴더 시각 + 이미지 수 + info 파일 시각이 모두 같아야 건너뛴다.
// 이미지 수를 따로 보는 이유: FAT32/exFAT 외장 드라이브는 안에 파일이 늘어도
// 폴더 시각이 안 바뀔 수 있어, 받다 만 폴더가 그 페이지 수로 굳어 버린다.
// info 파일 시각을 따로 보는 이유: 파일을 제자리에서 고치면 폴더 시각이 안 바뀐다.
export function isFolderUnchanged(
  cached: ScanCacheEntry | null | undefined,
  mtime: number,
  pageCount: number,
  infoMtime: number | null,
): boolean {
  if (!cached) return false;
  if (cached.file_mtime == null || cached.page_count == null) return false;
  return (
    cached.file_mtime === mtime &&
    cached.page_count === pageCount &&
    (cached.info_mtime ?? null) === infoMtime
  );
}

export async function countFolderImages(folderPath: string): Promise<number> {
  const entries = await fs.readdir(folderPath);
  return entries.filter(isImageFile).length;
}

// 폴더 책이 실제로 읽는 info 파일의 시각. 읽는 우선순위(안 > 옆)와 같아야 한다
export async function folderInfoMtime(
  folderPath: string,
): Promise<number | null> {
  return (
    (await fileMtimeOrNull(innerInfoPathFor(folderPath))) ??
    (await fileMtimeOrNull(sidecarPathFor(folderPath)))
  );
}

// 증분 스캔용 캐시 맵을 DB에서 로드한다.
// 경로 구분자를 역슬래시로 정규화하여 저장된 path(역슬래시)와 매칭시킨다.
export async function loadScanCache(
  directoryPath: string,
): Promise<Map<string, ScanCacheEntry>> {
  const map = new Map<string, ScanCacheEntry>();
  const rows = await db("Book")
    .select("path", "file_mtime", "file_size", "info_mtime", "page_count")
    .where(whereUnderPath("path", directoryPath));
  for (const row of rows) {
    map.set(row.path, {
      file_mtime: row.file_mtime,
      file_size: row.file_size,
      info_mtime: row.info_mtime,
      page_count: row.page_count,
    });
  }
  return map;
}
