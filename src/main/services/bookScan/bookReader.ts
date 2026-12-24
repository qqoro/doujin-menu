import fs from "fs/promises";
import path from "path";
import db from "../../db/index.js";
import { Book } from "../../db/types.js";
import { log as console } from "../../platform/index.js";
import { ParsedMetadata, parseInfoTxt } from "../../parsers/infoTxtParser.js";
import { innerInfoPathFor, sidecarPathFor } from "../bookInfo/infoFile.js";
import { computeFingerprint } from "../bookFingerprint/fingerprint.js";
import { cleanValue } from "./bookWriter.js";
import { countFolderImages, folderInfoMtime } from "./scanCache.js";
import { extractInfoTxtAndImageCountFromZip } from "./zipBook.js";

// 디스크의 폴더나 압축 파일 하나를 읽어 저장할 책 정보로 만든다. 책이 아니면 null
export async function readBookFromDisk(
  itemPath: string,
  {
    isDirectory,
    isFile,
    name,
    file_mtime,
    file_size,
    fingerprintFolder = false,
  }: {
    isDirectory: boolean;
    isFile: boolean;
    name: string;
    file_mtime?: number | null;
    file_size?: number | null;
    // 폴더 책의 지문은 이미지를 읽어야 해서 라이브러리 스캔은 뒤로 미룬다
    fingerprintFolder?: boolean;
  },
) {
  // 1. 반환할 책 데이터, 커버 경로, 메타데이터 객체를 초기화합니다.
  let bookData: Book | null = null;
  let infoMetadata: ParsedMetadata = {};

  // 2. info.txt 메타데이터를 찾고 파싱합니다.
  // 2-1. 폴더 내부에 있는 info.txt를 먼저 시도합니다.
  const infoTxtPath = innerInfoPathFor(itemPath);
  // 2-2. 같은 이름의 옆 파일을 다음으로 시도합니다. (예: 'MyBook/' → 'MyBook.info.txt', 'MyBook.cbz' → 'MyBook.cbz.info.txt')
  const parentInfoTxtPath = sidecarPathFor(itemPath);
  // 옆 파일을 읽었는지와 그 mtime. 압축 책의 증분 스캔 캐시 키로 쓴다
  let sidecarUsed = false;
  let info_mtime: number | null = null;

  try {
    const stats = await fs.stat(infoTxtPath);
    if (stats.isFile()) {
      infoMetadata = parseInfoTxt(await fs.readFile(infoTxtPath, "utf-8"));
    }
  } catch {
    // info.txt 파일이 없거나 읽을 수 없는 경우 무시하고 다음 단계로 진행합니다.
  }

  // 2-3. 폴더 내 info.txt가 없었을 경우, 옆 파일을 확인합니다.
  if (Object.keys(infoMetadata).length === 0) {
    try {
      const stats = await fs.stat(parentInfoTxtPath);
      if (stats.isFile()) {
        infoMetadata = parseInfoTxt(
          await fs.readFile(parentInfoTxtPath, "utf-8"),
        );
        sidecarUsed = Object.keys(infoMetadata).length > 0;
        info_mtime = stats.mtimeMs;
      }
    } catch {
      // 외부 info.txt 파일이 없거나 읽을 수 없는 경우 무시합니다.
    }
  }

  // 2-4. ZIP 파일의 info.txt는 아래 3-2단계에서 페이지 수와 함께 단일 순회로 추출합니다.
  // 옆 파일이 있으면 그쪽이 이긴다. 압축 안은 고칠 수 없어서 정보 수정은 옆 파일에 쓴다.

  // 3. 항목 유형(폴더 또는 파일)에 따라 책 데이터를 구성합니다.
  if (isDirectory) {
    // 3-1. 항목이 폴더일 경우
    const imageCount = await countFolderImages(itemPath);
    if (imageCount > 0) {
      // 이미지가 하나 이상 있을 경우에만 책으로 간주합니다.
      bookData = {
        title: cleanValue(infoMetadata.title) || name, // 메타데이터 제목이 있으면 사용, 없으면 폴더명을 제목으로 사용
        path: itemPath,
        page_count: imageCount,
        // @ts-expect-error string은 아니나 DB 삽입 시 정상 데이터
        added_at: db.fn.now(), // 추가된 시간 기록
        hitomi_id: cleanValue(infoMetadata.hitomi_id) || null,
        type: cleanValue(infoMetadata.type) || null,
        language_name_local: cleanValue(infoMetadata.language) || null,
        // 폴더 자체 mtime — '파일 수정 날짜' 정렬과 증분 스캔 캐시 키 (폴더 크기는 의미가 없어 저장하지 않음)
        file_mtime: file_mtime ?? null,
        info_mtime: await folderInfoMtime(itemPath),
        fingerprint: fingerprintFolder
          ? await computeFingerprint(itemPath)
          : null,
      };
    }
  } else if (isFile) {
    // 3-2. 항목이 파일일 경우 (ZIP/CBZ)
    const ext = path.extname(name).toLowerCase();
    if (ext === ".cbz" || ext === ".zip") {
      // ZIP을 한 번 열어 info.txt와 이미지 개수를 동시에 수집합니다.
      const {
        infoTxt: infoTxtContent,
        imageCount: pageCount,
        fingerprint,
      } = await extractInfoTxtAndImageCountFromZip(itemPath);
      if (infoTxtContent && !sidecarUsed) {
        infoMetadata = parseInfoTxt(infoTxtContent);
      }
      if (pageCount > 0) {
        // 이미지가 하나 이상 있을 경우에만 책으로 간주합니다.
        bookData = {
          title: cleanValue(infoMetadata.title) || path.basename(name, ext), // 메타데이터 제목이 있으면 사용, 없으면 파일명을 제목으로 사용
          path: itemPath,
          page_count: pageCount, // 계산된 페이지 수 사용
          // @ts-expect-error string은 아니나 DB 삽입 시 정상 데이터
          added_at: db.fn.now(),
          hitomi_id: cleanValue(infoMetadata.hitomi_id) || null,
          type: cleanValue(infoMetadata.type) || null,
          language_name_local: cleanValue(infoMetadata.language) || null,
          // 증분 스캔 캐시 키 (다음 스캔에서 이 값이 같으면 재스캔 건너뜀)
          file_mtime: file_mtime ?? null,
          file_size: file_size ?? null,
          info_mtime,
          fingerprint,
        };
      } else {
        // 이미지가 없는 ZIP 파일은 건너뜁니다.
        console.log(`[Main] 이미지가 없어 ZIP 파일을 건너뜁니다: ${itemPath}`);
      }
    }
  }

  // 4. 책 데이터가 성공적으로 생성되었는지 확인합니다.
  if (bookData) {
    // 4-1. info.txt에서 파싱한 메타데이터가 있다면, bookData를 최종적으로 업데이트합니다.
    // (폴더명/파일명 기반으로 생성된 기본 제목을 덮어쓸 수 있음)
    if (Object.keys(infoMetadata).length > 0) {
      bookData.title = cleanValue(infoMetadata.title) || bookData.title;
      bookData.hitomi_id =
        cleanValue(infoMetadata.hitomi_id) || bookData.hitomi_id;
      bookData.type = cleanValue(infoMetadata.type) || bookData.type;
      bookData.language_name_local =
        cleanValue(infoMetadata.language) || bookData.language_name_local;
    }

    // 5. 처리된 책 데이터, 메타데이터, 커버 경로를 반환합니다.
    return {
      bookData,
      infoMetadata,
    };
  }

  // 6. 책으로 처리할 수 없는 항목인 경우 null을 반환합니다.
  return null;
}
