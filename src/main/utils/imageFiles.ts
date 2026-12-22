import path from "path";
import { naturalSort } from "./index.js";

// 뷰어·썸네일·스캔이 서로 다른 목록을 쓰면 표지와 1페이지가 어긋난다.
export const IMAGE_EXTENSIONS = [
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".bmp",
] as const;

const EXTENSION_SET = new Set<string>(IMAGE_EXTENSIONS);

/**
 * 맥이 압축하거나 복사할 때 원본 옆에 만드는 부속 파일(`__MACOSX/책/._001.jpg`).
 * 확장자는 이미지지만 그림이 아니다.
 */
function isMacMetadata(fileName: string): boolean {
  const segments = fileName.split(/[\\/]/);
  return (
    segments[segments.length - 1].startsWith("._") ||
    segments.includes("__MACOSX")
  );
}

export function isImageFile(fileName: string): boolean {
  if (isMacMetadata(fileName)) return false;
  return EXTENSION_SET.has(path.extname(fileName).toLowerCase());
}

export function sortImageFiles(fileNames: string[]): string[] {
  return fileNames.filter(isImageFile).sort(naturalSort);
}

const MIME_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
};

export function imageMimeType(fileName: string): string {
  return (
    MIME_TYPES[path.extname(fileName).toLowerCase()] ??
    "application/octet-stream"
  );
}
