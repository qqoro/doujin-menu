import { createHash } from "crypto";
import fs from "fs/promises";
import path from "path";
import * as yauzl from "yauzl";
import { crc32 } from "zlib";
import { isArchivePath } from "../bookInfo/infoFile.js";
import { isImageFile, sortImageFiles } from "../../utils/imageFiles.js";
import { naturalSort } from "../../utils/index.js";

/** 내용까지 확인하는 앞쪽 페이지 수 */
export const HEAD_PAGE_COUNT = 3;

export interface ZipImageEntry {
  fileName: string;
  size: number;
  crc32: number;
}

/**
 * 책의 내용 지문.
 *
 * 전체 페이지의 바이트 크기와 앞 몇 장의 CRC만 쓴다. 파일 이름·info.txt·압축 여부는
 * 들어가지 않으므로 이름을 바꾸거나, 옮기거나, 폴더를 압축하거나 풀어도 값이 같다.
 * 폴더 책이 압축 책과 같은 값을 내려면 폴더에서 싸게 구할 수 있는 것만 써야 해서
 * 전 페이지 CRC를 쓰지 않는다.
 */
export function buildFingerprint(
  pageSizes: readonly number[],
  headCrcs: readonly number[],
): string | null {
  if (pageSizes.length === 0) return null;
  return createHash("sha256")
    .update(`v1|${pageSizes.join(",")}|${headCrcs.join(",")}`)
    .digest("hex")
    .slice(0, 32);
}

/** ZIP 목록에 이미 적혀 있는 크기와 CRC로 만든다. 압축을 풀지 않는다 */
export function fingerprintFromZipEntries(
  entries: readonly ZipImageEntry[],
): string | null {
  const pages = [...entries].sort((a, b) =>
    naturalSort(a.fileName, b.fileName),
  );
  return buildFingerprint(
    pages.map((page) => page.size),
    pages.slice(0, HEAD_PAGE_COUNT).map((page) => page.crc32),
  );
}

async function fingerprintOfZip(zipPath: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err) return reject(err);
      const entries: ZipImageEntry[] = [];

      zipfile.on("entry", (entry: yauzl.Entry) => {
        if (!entry.fileName.endsWith("/") && isImageFile(entry.fileName)) {
          entries.push({
            fileName: entry.fileName,
            size: entry.uncompressedSize,
            crc32: entry.crc32,
          });
        }
        zipfile.readEntry();
      });
      zipfile.on("end", () => resolve(fingerprintFromZipEntries(entries)));
      zipfile.on("error", (zipErr) => {
        zipfile.close();
        reject(zipErr);
      });

      zipfile.readEntry();
    });
  });
}

async function fingerprintOfFolder(folderPath: string): Promise<string | null> {
  const pages = sortImageFiles(await fs.readdir(folderPath));
  const sizes: number[] = [];
  for (const page of pages) {
    sizes.push((await fs.stat(path.join(folderPath, page))).size);
  }
  const headCrcs: number[] = [];
  for (const page of pages.slice(0, HEAD_PAGE_COUNT)) {
    headCrcs.push(crc32(await fs.readFile(path.join(folderPath, page))));
  }
  return buildFingerprint(sizes, headCrcs);
}

/** 읽지 못하면 null. 지문이 없는 책은 보관·복원 대상에서 빠질 뿐이다 */
export async function computeFingerprint(
  bookPath: string,
): Promise<string | null> {
  try {
    return isArchivePath(bookPath)
      ? await fingerprintOfZip(bookPath)
      : await fingerprintOfFolder(bookPath);
  } catch {
    return null;
  }
}
