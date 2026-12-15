import { dialog, ipcMain } from "electron";
import fg from "fast-glob";
import fs from "fs/promises";
import type { Knex } from "knex";
import os from "os"; // os 모듈 임포트
import PQueue from "p-queue"; // p-queue 임포트
import path from "path";
import yauzl from "yauzl";
import db from "../db/index.js";
import { Book } from "../db/types.js";
import { console } from "../main.js";
import { ParsedMetadata, parseInfoTxt } from "../parsers/infoTxtParser.js";
import { broadcast } from "../utils/broadcast.js";
import type { LibraryScanProgress } from "../../types/ipc.js";
import { whereUnderPath } from "../utils/libraryPath.js";
import { readZipPage } from "../utils/zipPages.js";
import { isImageFile } from "../utils/imageFiles.js";
import {
  fileMtimeOrNull,
  innerInfoPathFor,
  sidecarPathFor,
} from "../services/bookInfo/infoFile.js";
import {
  pairRelocatedBooks,
  type RelinkPair,
} from "../services/bookRelink/pairing.js";
import {
  getPrefixIndex,
  handleAutoDetectSeriesForBook,
  rebuildPrefixIndex,
} from "./seriesCollectionHandler.js";
import {
  generateThumbnailForBook,
  handleGenerateThumbnail,
} from "./thumbnailHandler.js"; // 썸네일 생성 함수 임포트

// Windows MAX_PATH 제한
const MAX_PATH_LENGTH = 260;

// 진행률 브로드캐스트 쓰로틀링을 위한 변수
let lastProgressBroadcastTime = 0;
const PROGRESS_BROADCAST_INTERVAL = 100; // 100ms 간격으로 쓰로틀링

// 진행률 브로드캐스트 함수
function broadcastScanProgress(progress: LibraryScanProgress) {
  const now = Date.now();
  // 쓰로틀링: 마지막 전송 후 PROGRESS_BROADCAST_INTERVAL이 지나지 않았으면 전송하지 않음
  // 단, 완료(phase: 'completed')나 시작(phase: 'counting') 단계는 즉시 전송
  if (
    now - lastProgressBroadcastTime < PROGRESS_BROADCAST_INTERVAL &&
    progress.phase !== "completed" &&
    progress.phase !== "counting"
  ) {
    return;
  }
  lastProgressBroadcastTime = now;

  broadcast("library-scan-progress", progress);
}

export function cleanValue(value: string | null | undefined): string | null {
  if (value === "N/A" || value === undefined || value === null) {
    return null;
  }
  return value;
}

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

async function countFolderImages(folderPath: string): Promise<number> {
  const entries = await fs.readdir(folderPath);
  return entries.filter(isImageFile).length;
}

// 폴더 책이 실제로 읽는 info 파일의 시각. 읽는 우선순위(안 > 옆)와 같아야 한다
async function folderInfoMtime(folderPath: string): Promise<number | null> {
  return (
    (await fileMtimeOrNull(innerInfoPathFor(folderPath))) ??
    (await fileMtimeOrNull(sidecarPathFor(folderPath)))
  );
}

// 증분 스캔용 캐시 맵을 DB에서 로드한다.
// 경로 구분자를 역슬래시로 정규화하여 저장된 path(역슬래시)와 매칭시킨다.
async function loadScanCache(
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

// 엔트리 순서상 첫 이미지를 쓰면 압축 순서에 따라 표지가 1페이지와 어긋난다.
export async function extractCoverFromZip(
  zipPath: string,
  outputPath: string,
): Promise<string | null> {
  const page = await readZipPage(zipPath, 0);

  if (!page) {
    console.log(`[Main] ${zipPath}에서 적합한 커버 이미지를 찾지 못했습니다.`);
    return null;
  }

  await fs.writeFile(outputPath, page.buffer);
  return outputPath;
}

// ZIP 파일을 한 번 열어 info.txt 내용과 이미지 개수를 단일 엔트리 순회로 동시에 수집한다.
export async function extractInfoTxtAndImageCountFromZip(
  zipPath: string,
): Promise<{ infoTxt: string | null; imageCount: number }> {
  return new Promise((resolve) => {
    let imageCount = 0;
    let infoTxt: string | null = null;
    let infoFound = false; // info.txt 엔트리를 발견했는지 여부
    let infoStreamDone = false; // info.txt 읽기 스트림이 완료(성공/실패)되었는지 여부
    let entriesEnded = false; // 엔트리 순회가 끝났는지 여부
    let resolved = false;
    // zipfile은 open 콜백에서 할당되므로 클로저 외부에서 참조하기 위한 변수
    let openedZipfile: yauzl.ZipFile | null = null;

    // 두 조건(엔트리 순회 종료 + info.txt 처리 완료)이 모두 충족되면 resolve.
    // info.txt가 없는 경우에는 엔트리 순회 종료만으로 충분하다.
    const finish = () => {
      if (resolved) return;
      if (entriesEnded && (infoStreamDone || !infoFound)) {
        resolved = true;
        if (openedZipfile) {
          try {
            openedZipfile.close();
          } catch {
            // 이미 닫혀 있거나 닫기 불가능한 경우 무시
          }
        }
        resolve({ infoTxt, imageCount });
      }
    };

    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err) {
        console.error(`[Main] ZIP 파일 열기 오류 ${zipPath}:`, err);
        return resolve({ infoTxt: null, imageCount: 0 });
      }
      openedZipfile = zipfile;

      zipfile.on("entry", (entry) => {
        // 이미지 개수 카운트 (처음부터 끝까지 모든 엔트리 누적)
        if (entry.fileName.match(/\.(jpg|jpeg|png|webp|gif|bmp)$/i)) {
          imageCount++;
        }

        // info.txt를 발견하면 백그라운드로 읽기 시작하고, 순회는 멈추지 않고 계속 진행.
        // 읽기 스트림 완료를 기다리지 않고 바로 다음 엔트리로 넘어간다.
        if (entry.fileName === "info.txt" && !infoFound) {
          infoFound = true;
          console.log(`[Main] ZIP에서 info.txt 발견: ${zipPath}`);
          zipfile.openReadStream(entry, (readErr, readStream) => {
            if (readErr) {
              console.error(
                `[Main] ZIP에서 info.txt 읽기 오류 ${zipPath}:`,
                readErr,
              );
              infoStreamDone = true;
              finish();
              return;
            }
            let fileContent = "";
            readStream.on("data", (chunk) => (fileContent += chunk.toString()));
            readStream.on("end", () => {
              infoTxt = fileContent;
              infoStreamDone = true;
              console.log(`[Main] ZIP에서 info.txt 내용 추출 성공: ${zipPath}`);
              finish();
            });
            readStream.on("error", (readErr) => {
              console.error(
                `[Main] ZIP에서 info.txt 스트림 읽기 오류 ${zipPath}:`,
                readErr,
              );
              infoStreamDone = true;
              finish();
            });
          });
        }

        // 다음 엔트리로 진행 (info.txt 읽기 완료와 무관하게 계속 순회)
        zipfile.readEntry();
      });

      zipfile.on("end", () => {
        entriesEnded = true;
        finish();
      });

      zipfile.on("error", (zipErr) => {
        console.error(`[Main] ZIP 파일 처리 중 오류 ${zipPath}:`, zipErr);
        if (!resolved) {
          resolved = true;
          try {
            zipfile.close();
          } catch {
            // 이미 닫혀 있는 경우 무시
          }
          resolve({ infoTxt, imageCount });
        }
      });

      zipfile.readEntry(); // 엔트리 읽기 시작
    });
  });
}

export const handleAddBooksFromDirectory = async () => {
  const { filePaths } = await dialog.showOpenDialog({
    properties: ["openDirectory"],
  });

  if (!filePaths || filePaths.length === 0) {
    return;
  }

  const directoryPath = filePaths[0];
  const { added, updated, deleted } = await scanDirectory(directoryPath);
  const books = await db("Book")
    .select("id")
    .where(whereUnderPath("path", directoryPath))
    .and.where("cover_path", null);
  const thumbnailQueue = new PQueue({ concurrency: os.cpus().length });
  await thumbnailQueue.addAll(
    books.map((book) => () => handleGenerateThumbnail(book.id)),
  );
  console.log(
    `[Main] ${directoryPath}에 대한 초기 스캔 완료: 추가 ${added}, 업데이트 ${updated}, 삭제 ${deleted}`,
  );
};

export const handleSelectFolder = async () => {
  const { filePaths } = await dialog.showOpenDialog({
    properties: ["openDirectory"],
  });

  if (filePaths && filePaths.length > 0) {
    return { success: true, path: filePaths[0] };
  } else {
    return { success: false };
  }
};

async function processBookItem(
  itemPath: string,
  {
    isDirectory,
    isFile,
    name,
    file_mtime,
    file_size,
  }: {
    isDirectory: boolean;
    isFile: boolean;
    name: string;
    file_mtime?: number | null;
    file_size?: number | null;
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
      };
    }
  } else if (isFile) {
    // 3-2. 항목이 파일일 경우 (ZIP/CBZ)
    const ext = path.extname(name).toLowerCase();
    if (ext === ".cbz" || ext === ".zip") {
      // ZIP을 한 번 열어 info.txt와 이미지 개수를 동시에 수집합니다.
      const { infoTxt: infoTxtContent, imageCount: pageCount } =
        await extractInfoTxtAndImageCountFromZip(itemPath);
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

// 청크 단위로 책을 처리하여 DB에 저장하는 헬퍼 함수
async function processBatchInTransaction(
  batch: { bookData: Book; infoMetadata: ParsedMetadata }[],
  trx: Knex.Transaction,
): Promise<{
  added: number;
  updated: number;
  newBookIds: number[];
  thumbnailNeeded: number[];
}> {
  let addedCount = 0;
  let updatedCount = 0;
  const newBookIds: number[] = [];
  const thumbnailNeeded: number[] = [];

  const batchPaths = batch.map((p) => p.bookData.path);
  const existingBooksInBatch = await trx("Book")
    .select("id", "path", "cover_path")
    .whereIn("path", batchPaths);

  for (const processedBook of batch) {
    const { bookData, infoMetadata } = processedBook;
    const existingBook = existingBooksInBatch.find(
      (b) => b.path === bookData.path,
    );

    let bookId: number;
    if (existingBook) {
      bookId = existingBook.id;
      await trx("Book")
        .where("id", bookId)
        .update({
          title: cleanValue(bookData.title),
          page_count: bookData.page_count,
          hitomi_id: cleanValue(bookData.hitomi_id),
          type: cleanValue(bookData.type),
          language_name_english: cleanValue(bookData.language_name_english),
          language_name_local: cleanValue(bookData.language_name_local),
          file_mtime: bookData.file_mtime ?? null,
          file_size: bookData.file_size ?? null,
          info_mtime: bookData.info_mtime ?? null,
        });
      updatedCount++;

      // 업데이트를 위해 기존 연결 제거
      await trx("BookArtist").where("book_id", bookId).del();
      await trx("BookTag").where("book_id", bookId).del();
      await trx("BookSeries").where("book_id", bookId).del();
      await trx("BookGroup").where("book_id", bookId).del();
      await trx("BookCharacter").where("book_id", bookId).del();
    } else {
      const bookToInsert = {
        title: cleanValue(bookData.title),
        path: bookData.path,
        page_count: bookData.page_count || 0,
        added_at: bookData.added_at,
        hitomi_id: cleanValue(bookData.hitomi_id),
        type: cleanValue(bookData.type),
        language_name_english: cleanValue(bookData.language_name_english),
        language_name_local: cleanValue(bookData.language_name_local),
        file_mtime: bookData.file_mtime ?? null,
        file_size: bookData.file_size ?? null,
        info_mtime: bookData.info_mtime ?? null,
      };
      const result = await trx("Book").insert(bookToInsert);
      bookId = result[0];
      addedCount++;
      newBookIds.push(bookId);
    }

    // 아티스트 처리
    const artistsToProcess =
      infoMetadata.artists?.map((a) => cleanValue(a.name)).filter(Boolean) ||
      [];
    for (const artistName of artistsToProcess) {
      let artist = await trx("Artist").where("name", artistName).first();
      if (!artist) {
        const [newArtistId] = await trx("Artist").insert({ name: artistName });
        artist = { id: newArtistId, name: artistName };
      }
      await trx("BookArtist").insert({ book_id: bookId, artist_id: artist.id });
    }

    // 그룹 처리
    const groupsToProcess =
      infoMetadata.groups?.map((g) => cleanValue(g.name)).filter(Boolean) || [];
    for (const groupName of groupsToProcess) {
      let group = await trx("Group").where("name", groupName).first();
      if (!group) {
        const [newGroupId] = await trx("Group").insert({ name: groupName });
        group = { id: newGroupId, name: groupName };
      }
      await trx("BookGroup").insert({ book_id: bookId, group_id: group.id });
    }

    // 캐릭터 처리
    const charactersToProcess =
      infoMetadata.characters?.map((c) => cleanValue(c.name)).filter(Boolean) ||
      [];
    for (const characterName of charactersToProcess) {
      let character = await trx("Character")
        .where("name", characterName)
        .first();
      if (!character) {
        const [newCharacterId] = await trx("Character").insert({
          name: characterName,
        });
        character = { id: newCharacterId, name: characterName };
      }
      await trx("BookCharacter").insert({
        book_id: bookId,
        character_id: character.id,
      });
    }

    // 태그 처리
    const tagsToProcess =
      infoMetadata.tags?.map((t) => cleanValue(t.name)).filter(Boolean) || [];
    for (const tagName of tagsToProcess) {
      let tag = await trx("Tag").where("name", tagName).first();
      if (!tag) {
        const [newTagId] = await trx("Tag").insert({ name: tagName });
        tag = { id: newTagId, name: tagName };
      }
      await trx("BookTag").insert({ book_id: bookId, tag_id: tag.id });
    }

    // 시리즈 처리
    if (infoMetadata.series && infoMetadata.series.length > 0) {
      const seriesName = infoMetadata.series[0].name;
      let series = await trx("Series").where("name", seriesName).first();
      if (!series) {
        const [newSeriesId] = await trx("Series").insert({ name: seriesName });
        series = { id: newSeriesId, name: seriesName };
      }
      await trx("BookSeries").insert({ book_id: bookId, series_id: series.id });
    }

    // 썸네일 생성 필요 여부 결정
    const currentBookInDb = existingBooksInBatch.find((b) => b.id === bookId);
    let shouldGenerateThumbnail = false;
    if (!currentBookInDb?.cover_path) {
      shouldGenerateThumbnail = true;
    } else {
      try {
        await fs.access(currentBookInDb.cover_path);
      } catch {
        shouldGenerateThumbnail = true;
        console.warn(
          `[Main] 기존 썸네일 파일을 찾을 수 없어 재생성합니다: Book ID ${bookId}`,
        );
      }
    }

    if (shouldGenerateThumbnail) {
      thumbnailNeeded.push(bookId);
    }
  }

  return {
    added: addedCount,
    updated: updatedCount,
    newBookIds,
    thumbnailNeeded,
  };
}

// 라이브러리 루트 폴더 접근 가능 여부 확인
// ENOENT(부재)/EACCES(권한) 등 모든 실패를 "접근 불가"로 보수적으로 처리한다.
export async function isPathAccessible(dirPath: string): Promise<boolean> {
  try {
    await fs.access(dirPath);
    return true;
  } catch {
    return false;
  }
}

// 모든 창에 books-updated를 전파해 라이브러리 화면 쿼리 캐시를 즉시 무효화
function broadcastBooksUpdated() {
  broadcast("books-updated");
}

// 해당 경로 하위의 모든 책을 오프라인 상태로 표시하고 처리된 개수를 반환
export async function markBooksOfflineUnderPath(
  directoryPath: string,
): Promise<number> {
  const count = await db("Book")
    .where(whereUnderPath("path", directoryPath))
    .where("is_offline", false)
    .update({ is_offline: true });

  // 화면에 즉시 반영되도록 변경이 있을 때만 브로드캐스트
  if (count > 0) broadcastBooksUpdated();
  return count;
}

// 해당 경로 하위의 모든 오프라인 책을 온라인 상태로 복귀
export async function restoreBooksOnlineUnderPath(
  directoryPath: string,
): Promise<number> {
  const count = await db("Book")
    .where(whereUnderPath("path", directoryPath))
    .where("is_offline", true)
    .update({ is_offline: false });

  // 화면에 즉시 반영되도록 변경이 있을 때만 브로드캐스트
  if (count > 0) broadcastBooksUpdated();
  return count;
}

const BOOK_RELATION_TABLES = [
  "BookArtist",
  "BookTag",
  "BookSeries",
  "BookGroup",
  "BookCharacter",
] as const;

/**
 * 이름이 바뀐 책을 옛 행에 다시 연결한다.
 *
 * 그냥 두면 새 경로는 새 책으로 들어가고 옛 행은 지워져, 즐겨찾기·별점·읽던
 * 페이지·열람 기록·시리즈 소속이 함께 사라진다. 그것들이 모두 옛 id에 묶여 있으니
 * 옛 행의 경로를 바꾸고 방금 만든 새 행을 지운다.
 */
async function relinkMovedBooks(
  directoryPath: string,
  foundPaths: Set<string>,
  addedIds: number[],
): Promise<RelinkPair[]> {
  if (addedIds.length === 0) return [];
  // 루트가 도중에 끊기면 모든 책이 사라진 것으로 보이므로 짝짓지 않는다
  if (!(await isPathAccessible(directoryPath))) return [];

  const rows = await db("Book")
    .select("id", "path", "page_count", "file_mtime", "file_size", "hitomi_id")
    .where(whereUnderPath("path", directoryPath));
  const addedIdSet = new Set(addedIds);
  const missing = rows.filter((row) => !foundPaths.has(row.path));
  if (missing.length === 0) return [];
  const added = rows.filter((row) => addedIdSet.has(row.id));

  const pairs = pairRelocatedBooks(missing, added);
  if (pairs.length === 0) return [];

  await db.transaction(async (trx) => {
    for (const pair of pairs) {
      for (const table of BOOK_RELATION_TABLES) {
        await trx(table).where("book_id", pair.addedId).del();
      }
      // 경로가 유니크라 새 행을 먼저 지워야 옛 행이 그 경로를 받을 수 있다
      await trx("Book").where("id", pair.addedId).del();
      await trx("Book")
        .where("id", pair.missingId)
        .update({ path: pair.newPath });
    }
  });

  for (const pair of pairs) {
    await moveSidecar(pair.oldPath, pair.newPath);
    // 제목(폴더명일 때)·옆 파일 내용·캐시 키를 새 경로 기준으로 다시 읽는다
    await scanFile(pair.newPath);
    console.log(
      `[Main] 이름이 바뀐 책 다시 연결: ${pair.oldPath} → ${pair.newPath}`,
    );
  }
  return pairs;
}

/**
 * 옆 파일은 책 이름을 따라가야 한다. 압축 책은 옆 파일이 압축 안의 info.txt를
 * 이기므로, 옛 이름에 남겨 두면 정보 수정으로 고친 내용이 조용히 되돌아간다.
 */
async function moveSidecar(oldPath: string, newPath: string) {
  const target = sidecarPathFor(newPath);
  if ((await fileMtimeOrNull(target)) !== null) return;
  try {
    await fs.rename(sidecarPathFor(oldPath), target);
  } catch {
    // 옛 옆 파일이 없으면 옮길 것도 없다
  }
}

// 스캔에서 발견되지 않은 책 정리.
// 스캔 도중 외장하드가 분리된 경우를 대비해 삭제 직전에 루트 접근을 재확인하고,
// 접근 불가 시 삭제 대신 오프라인 마킹한다.
export async function cleanupMissingBooks(
  directoryPath: string,
  foundPaths: Set<string>,
): Promise<{ deleted: number; offline: boolean }> {
  if (!(await isPathAccessible(directoryPath))) {
    await markBooksOfflineUnderPath(directoryPath);
    console.warn(
      `[Main] 삭제 단계 직전 폴더 접근 불가 감지: ${directoryPath} — 삭제를 건너뛰고 오프라인으로 표시`,
    );
    return { deleted: 0, offline: true };
  }

  let deletedCount = 0;
  await db.transaction(async (trx) => {
    const existingBooksInDb = await trx("Book")
      .select("id", "path", "cover_path")
      .where(whereUnderPath("path", directoryPath));

    const booksToDelete = existingBooksInDb.filter(
      (book) => !foundPaths.has(book.path),
    );

    for (const book of booksToDelete) {
      await trx("BookArtist").where("book_id", book.id).del();
      await trx("BookTag").where("book_id", book.id).del();
      await trx("BookSeries").where("book_id", book.id).del();
      await trx("BookGroup").where("book_id", book.id).del();
      await trx("BookCharacter").where("book_id", book.id).del();
      await trx("Book").where("id", book.id).del();
      deletedCount++;

      if (book.cover_path) {
        try {
          await fs.unlink(book.cover_path);
        } catch (e) {
          console.error(`[Main] 썸네일 파일 삭제 실패 ${book.cover_path}:`, e);
        }
      }
    }
  });
  return { deleted: deletedCount, offline: false };
}

export async function scanDirectory(
  directoryPath: string,
  options: { force?: boolean } = {},
): Promise<{
  added: number;
  updated: number;
  deleted: number;
  foundPaths: Set<string>;
  bookIdsToGenerateThumbnails: number[];
  offline?: boolean; // 루트 접근 불가로 오프라인 처리됨
  offlineCount?: number; // 오프라인 처리된 책 수
}> {
  const { force = false } = options; // true면 캐시 무시 강제 재스캔 (수동 재스캔 시)
  const MAX_SCAN_DEPTH = 100;
  const CHUNK_SIZE = 100; // 메모리 최적화를 위한 청크 크기
  console.log(
    `[Main] 디렉토리 스캔 중 (fast-glob 스트림 사용): ${directoryPath}`,
  );

  // 증분 스캔 캐시 맵. force면 빈 맵을 써서 변경 여부와 무관하게 모두 처리한다.
  const scanCache = force
    ? new Map<string, ScanCacheEntry>()
    : await loadScanCache(directoryPath);

  const totalFoundBookPathsInScan = new Set<string>();
  let totalAddedCount = 0;
  let totalUpdatedCount = 0;
  let totalDeletedCount = 0;
  let allBookIdsToGenerateThumbnails: number[] = [];
  let allNewlyAddedBookIds: number[] = [];

  // 진행률 추적을 위한 변수
  let processedFileCount = 0;
  let totalFileCount = 0;
  let currentFileName: string | null = null;

  // 진행률 업데이트 헬퍼 함수
  const updateProgress = (
    phase: LibraryScanProgress["phase"],
    extra: Partial<LibraryScanProgress> = {},
  ) => {
    const progress =
      totalFileCount > 0
        ? Math.round((processedFileCount / totalFileCount) * 100)
        : 0;
    broadcastScanProgress({
      folderPath: directoryPath,
      phase,
      progress,
      currentFile: currentFileName,
      processedCount: processedFileCount,
      totalCount: totalFileCount,
      addedCount: totalAddedCount,
      updatedCount: totalUpdatedCount,
      deletedCount: totalDeletedCount,
      ...extra,
    });
  };

  try {
    // 루트 폴더 접근 확인: 외장하드 분리 등으로 접근 불가 시
    // 삭제 대신 오프라인 마킹 후 조기 반환 (데이터 보존)
    if (!(await isPathAccessible(directoryPath))) {
      const offlineCount = await markBooksOfflineUnderPath(directoryPath);
      console.warn(
        `[Main] 라이브러리 폴더 접근 불가: ${directoryPath} — ${offlineCount}권을 오프라인으로 표시`,
      );
      broadcastScanProgress({
        folderPath: directoryPath,
        phase: "completed",
        progress: 100,
        currentFile: null,
        processedCount: 0,
        totalCount: 0,
        addedCount: 0,
        updatedCount: 0,
        deletedCount: 0,
      });
      return {
        added: 0,
        updated: 0,
        deleted: 0,
        foundPaths: totalFoundBookPathsInScan,
        bookIdsToGenerateThumbnails: [],
        offline: true,
        offlineCount,
      };
    }

    // 접근 가능: 이전에 오프라인 처리된 책들을 온라인으로 복귀
    await restoreBooksOnlineUnderPath(directoryPath);

    // 1단계: 파일 수 카운트
    updateProgress("counting");
    console.log(`[Main] 파일 수 카운트 중...`);

    // 폴더와 ZIP 파일 수 카운트
    const countStream = fg.stream(["**/*"], {
      cwd: directoryPath,
      absolute: true,
      deep: MAX_SCAN_DEPTH,
      onlyFiles: false,
      objectMode: true,
    });

    for await (const entry of countStream) {
      const entryObj = entry as unknown as fg.Entry;
      const itemPath = entryObj.path.replaceAll("/", "\\");
      const ext = path.extname(itemPath).toLowerCase();
      const isDirectory = entryObj.dirent.isDirectory();
      const isFile = entryObj.dirent.isFile();
      const isZip = isFile && (ext === ".cbz" || ext === ".zip");

      if (isDirectory || isZip) {
        totalFileCount++;
      }
    }

    console.log(`[Main] 총 ${totalFileCount}개의 항목을 스캔합니다.`);
    updateProgress("scanning");

    // 2단계: 실제 스캔 처리
    const stream = fg.stream(["**/*"], {
      cwd: directoryPath,
      absolute: true,
      deep: MAX_SCAN_DEPTH,
      onlyFiles: false,
      objectMode: true,
    });

    // 청크 단위로 처리하기 위한 버퍼
    const processedBooksChunk: {
      bookData: Book;
      infoMetadata: ParsedMetadata;
    }[] = [];

    for await (const entry of stream) {
      const entryObj = entry as unknown as fg.Entry;
      const itemPath = entryObj.path.replaceAll("/", "\\");

      if (itemPath.length >= MAX_PATH_LENGTH) {
        console.warn(
          `[Main] 긴 경로로 인해 파일 건너뛰기 (>${MAX_PATH_LENGTH}자): ${itemPath}`,
        );
        continue;
      }

      try {
        // objectMode로 dirent 사용하여 fs.stat 호출 최소화
        const ext = path.extname(itemPath).toLowerCase();
        const isDirectory = entryObj.dirent.isDirectory();
        const isFile = entryObj.dirent.isFile();
        const isZip = isFile && (ext === ".cbz" || ext === ".zip");

        if (!isDirectory && !isZip) {
          continue;
        }

        // 진행률 업데이트
        processedFileCount++;
        currentFileName = path.basename(itemPath);

        // 증분 스캔: 안 바뀐 책은 다시 읽지 않고 DB 갱신도 생략하고 발견 표시만 남긴다.
        let entryStat: { mtimeMs: number; size: number } | null = null;
        try {
          const stat = await fs.stat(itemPath);
          entryStat = { mtimeMs: stat.mtimeMs, size: stat.size };
        } catch {
          // stat 실패 시 캐시 비교 없이 그대로 처리한다. (mtime은 null로 저장됨)
        }
        const cached = scanCache.get(itemPath);
        let unchanged = false;
        if (entryStat && cached) {
          if (isZip) {
            unchanged = isZipUnchanged(
              cached,
              entryStat.mtimeMs,
              entryStat.size,
              await fileMtimeOrNull(sidecarPathFor(itemPath)),
            );
          } else if (isDirectory) {
            unchanged = isFolderUnchanged(
              cached,
              entryStat.mtimeMs,
              await countFolderImages(itemPath),
              await folderInfoMtime(itemPath),
            );
          }
        }
        if (unchanged) {
          totalFoundBookPathsInScan.add(itemPath); // 삭제 대상에서 제외
          updateProgress("scanning");
          continue;
        }

        const bookResult = await processBookItem(itemPath, {
          isDirectory,
          isFile,
          name: path.basename(itemPath),
          file_mtime: entryStat?.mtimeMs,
          // 폴더의 파일 크기는 의미가 없으므로 ZIP일 때만 저장
          file_size: isZip ? entryStat?.size : undefined,
        });

        if (bookResult) {
          processedBooksChunk.push(bookResult);
          totalFoundBookPathsInScan.add(bookResult.bookData.path);

          // 청크가 가득 차면 DB에 저장하고 메모리 해제
          if (processedBooksChunk.length >= CHUNK_SIZE) {
            await db.transaction(async (trx) => {
              const result = await processBatchInTransaction(
                processedBooksChunk,
                trx,
              );
              totalAddedCount += result.added;
              totalUpdatedCount += result.updated;
              allNewlyAddedBookIds.push(...result.newBookIds);
              allBookIdsToGenerateThumbnails.push(...result.thumbnailNeeded);
            });
            // 진행률 업데이트
            updateProgress("scanning");
            // 메모리 해제를 위해 청크 비우기
            processedBooksChunk.length = 0;
            // 이벤트 루프에 양보하여 GC가 메모리를 정리할 기회 제공
            await new Promise<void>((resolve) => setImmediate(() => resolve()));
          }
        }
      } catch (fileProcessError) {
        console.error(`[Main] 파일 처리 오류 ${itemPath}:`, fileProcessError);
        continue;
      }
    }

    // 남은 항목 처리 (마지막 청크)
    if (processedBooksChunk.length > 0) {
      await db.transaction(async (trx) => {
        const result = await processBatchInTransaction(
          processedBooksChunk,
          trx,
        );
        totalAddedCount += result.added;
        totalUpdatedCount += result.updated;
        allNewlyAddedBookIds.push(...result.newBookIds);
        allBookIdsToGenerateThumbnails.push(...result.thumbnailNeeded);
      });
    }

    const relinked = await relinkMovedBooks(
      directoryPath,
      totalFoundBookPathsInScan,
      allNewlyAddedBookIds,
    );
    if (relinked.length > 0) {
      const droppedIds = new Set(relinked.map((pair) => pair.addedId));
      const keep = (bookId: number) => !droppedIds.has(bookId);
      allNewlyAddedBookIds = allNewlyAddedBookIds.filter(keep);
      allBookIdsToGenerateThumbnails =
        allBookIdsToGenerateThumbnails.filter(keep);
      totalAddedCount -= relinked.length;
      totalUpdatedCount += relinked.length;
    }

    // 삭제 처리 (삭제 직전 루트 접근 재확인 포함)
    const cleanupResult = await cleanupMissingBooks(
      directoryPath,
      totalFoundBookPathsInScan,
    );
    totalDeletedCount = cleanupResult.deleted;

    if (!cleanupResult.offline) {
      await db("LibraryFolderScan")
        .insert({ path: directoryPath, scanned_at: new Date().toISOString() })
        .onConflict("path")
        .merge();
    }

    // 3단계: 썸네일 생성
    if (allBookIdsToGenerateThumbnails.length > 0) {
      console.log(
        `[Main] 스캔 후 ${allBookIdsToGenerateThumbnails.length}권의 책에 대한 썸네일 생성 중...`,
      );

      // 썸네일 진행률 추적
      let thumbnailsProcessed = 0;
      const totalThumbnails = allBookIdsToGenerateThumbnails.length;

      const updateThumbnailProgress = () => {
        thumbnailsProcessed++;
        const progress = Math.round(
          (thumbnailsProcessed / totalThumbnails) * 100,
        );
        broadcastScanProgress({
          folderPath: directoryPath,
          phase: "thumbnails",
          progress,
          currentFile: `썸네일 생성 중 (${thumbnailsProcessed}/${totalThumbnails})`,
          processedCount: processedFileCount,
          totalCount: totalFileCount,
          addedCount: totalAddedCount,
          updatedCount: totalUpdatedCount,
          deletedCount: totalDeletedCount,
        });
      };

      const queue = new PQueue({ concurrency: os.cpus().length });
      const THUMBNAIL_CHUNK_SIZE = 100;
      const thumbnailChunk: { bookId: number; thumbnailPath: string }[] = [];

      // 썸네일 배치 업데이트 함수
      const flushThumbnailChunk = async () => {
        if (thumbnailChunk.length === 0) return;
        await db.transaction(async (updateTrx) => {
          for (const { bookId, thumbnailPath } of thumbnailChunk) {
            await updateTrx("Book")
              .where("id", bookId)
              .update({ cover_path: thumbnailPath });
          }
        });
        thumbnailChunk.length = 0;
      };

      for (const bookId of allBookIdsToGenerateThumbnails) {
        queue.add(async () => {
          const result = await generateThumbnailForBook(bookId);
          if (result) {
            thumbnailChunk.push(result);
            // 청크가 가득 차면 DB 업데이트
            if (thumbnailChunk.length >= THUMBNAIL_CHUNK_SIZE) {
              await flushThumbnailChunk();
            }
          }
          updateThumbnailProgress();
        });
      }
      await queue.onIdle();
      // 남은 썸네일 업데이트
      await flushThumbnailChunk();
      console.log(`[Main] 스캔 후 썸네일 생성 및 업데이트 완료.`);
    }

    // 4단계: 시리즈 자동 감지
    if (allNewlyAddedBookIds.length > 0) {
      // PrefixIndex가 없으면 먼저 구축 (폴백 경로의 전체 로드 방지)
      if (!getPrefixIndex()) {
        console.log("[Main] PrefixIndex가 없음. 스캔 전 구축 시작...");
        await rebuildPrefixIndex();
        console.log("[Main] PrefixIndex 구축 완료.");
      }

      console.log(
        `[Main] ${allNewlyAddedBookIds.length}권의 새 책 추가됨. 전체 시리즈 자동 감지 시작...`,
      );

      // 시리즈 감지 진행률 표시
      broadcastScanProgress({
        folderPath: directoryPath,
        phase: "series",
        progress: 0,
        currentFile: "시리즈 자동 감지 중...",
        processedCount: processedFileCount,
        totalCount: totalFileCount,
        addedCount: totalAddedCount,
        updatedCount: totalUpdatedCount,
        deletedCount: totalDeletedCount,
      });

      // 증분 시리즈 감지: 새로 추가된 책에 대해서만 개별 감지 실행
      let seriesCreated = 0;
      let seriesMatched = 0;

      for (const bookId of allNewlyAddedBookIds) {
        try {
          const result = await handleAutoDetectSeriesForBook(bookId);
          if (result.matched) {
            if (result.action === "new_series") seriesCreated++;
            else seriesMatched++;
          }
        } catch (error) {
          console.error(`[Main] 책 ${bookId} 시리즈 감지 실패:`, error);
        }
      }

      if (seriesCreated > 0 || seriesMatched > 0) {
        console.log(
          `[Main] 증분 시리즈 감지 완료: ${seriesCreated}개 새 시리즈 생성, ${seriesMatched}개 기존 시리즈에 추가`,
        );
      }
    }

    // 5단계: 완료
    broadcastScanProgress({
      folderPath: directoryPath,
      phase: "completed",
      progress: 100,
      currentFile: null,
      processedCount: processedFileCount,
      totalCount: totalFileCount,
      addedCount: totalAddedCount,
      updatedCount: totalUpdatedCount,
      deletedCount: totalDeletedCount,
    });

    return {
      added: totalAddedCount,
      updated: totalUpdatedCount,
      deleted: totalDeletedCount,
      foundPaths: totalFoundBookPathsInScan,
      bookIdsToGenerateThumbnails: allBookIdsToGenerateThumbnails,
      offline: cleanupResult.offline,
    };
  } catch (error) {
    console.error(`[Main] 디렉토리 스캔 중 오류: ${directoryPath}`, error);
    throw error;
  }
}

export async function scanFile(filePath: string) {
  try {
    const stats = await fs.stat(filePath);
    const processedBook = await processBookItem(filePath, {
      isDirectory: stats.isDirectory(),
      isFile: stats.isFile(),
      name: path.basename(filePath),
      // '파일 수정 날짜' 정렬 및 증분 스캔 캐시용 (폴더 크기는 의미가 없어 제외)
      file_mtime: stats.mtimeMs,
      file_size: stats.isFile() ? stats.size : undefined,
    });

    if (processedBook) {
      const { bookData, infoMetadata } = processedBook;
      let bookId: number | undefined;
      let shouldGenerateThumbnail = false;

      await db.transaction(async (trx) => {
        const existingBook = await trx("Book")
          .where("path", bookData.path)
          .first();

        if (existingBook) {
          bookId = existingBook.id;
          await trx("Book")
            .where("id", bookId)
            .update({
              title: cleanValue(bookData.title),
              page_count: bookData.page_count,
              hitomi_id: cleanValue(bookData.hitomi_id),
              type: cleanValue(bookData.type),
              language_name_english: cleanValue(bookData.language_name_english),
              language_name_local: cleanValue(bookData.language_name_local),
              file_mtime: bookData.file_mtime ?? null,
              file_size: bookData.file_size ?? null,
              info_mtime: bookData.info_mtime ?? null,
            });

          // 업데이트를 위해 기존 연결 제거
          await trx("BookArtist").where("book_id", bookId).del();
          await trx("BookTag").where("book_id", bookId).del();
          await trx("BookSeries").where("book_id", bookId).del();
          await trx("BookGroup").where("book_id", bookId).del();
          await trx("BookCharacter").where("book_id", bookId).del();
        } else {
          const bookToInsert = {
            title: cleanValue(bookData.title),
            path: bookData.path,
            page_count: bookData.page_count || 0,
            added_at: bookData.added_at,
            hitomi_id: cleanValue(bookData.hitomi_id),
            type: cleanValue(bookData.type),
            language_name_english: cleanValue(bookData.language_name_english),
            language_name_local: cleanValue(bookData.language_name_local),
            file_mtime: bookData.file_mtime ?? null,
            file_size: bookData.file_size ?? null,
            info_mtime: bookData.info_mtime ?? null,
          };
          const result = await trx("Book").insert(bookToInsert);
          bookId = result[0];
        }

        // 아티스트, 그룹, 캐릭터, 태그, 시리즈 처리
        const artistsToProcess =
          infoMetadata.artists
            ?.map((a) => cleanValue(a.name))
            .filter(Boolean) || [];
        for (const artistName of artistsToProcess) {
          let artist = await trx("Artist").where("name", artistName).first();
          if (!artist) {
            const [newArtistId] = await trx("Artist").insert({
              name: artistName,
            });
            artist = { id: newArtistId, name: artistName };
          }
          await trx("BookArtist").insert({
            book_id: bookId,
            artist_id: artist.id,
          });
        }

        const groupsToProcess =
          infoMetadata.groups?.map((g) => cleanValue(g.name)).filter(Boolean) ||
          [];
        for (const groupName of groupsToProcess) {
          let group = await trx("Group").where("name", groupName).first();
          if (!group) {
            const [newGroupId] = await trx("Group").insert({
              name: groupName,
            });
            group = { id: newGroupId, name: groupName };
          }
          await trx("BookGroup").insert({
            book_id: bookId,
            group_id: group.id,
          });
        }

        const charactersToProcess =
          infoMetadata.characters
            ?.map((c) => cleanValue(c.name))
            .filter(Boolean) || [];
        for (const characterName of charactersToProcess) {
          let character = await trx("Character")
            .where("name", characterName)
            .first();
          if (!character) {
            const [newCharacterId] = await trx("Character").insert({
              name: characterName,
            });
            character = { id: newCharacterId, name: characterName };
          }
          await trx("BookCharacter").insert({
            book_id: bookId,
            character_id: character.id,
          });
        }

        const tagsToProcess =
          infoMetadata.tags?.map((t) => cleanValue(t.name)).filter(Boolean) ||
          [];
        for (const tagName of tagsToProcess) {
          let tag = await trx("Tag").where("name", tagName).first();
          if (!tag) {
            const [newTagId] = await trx("Tag").insert({ name: tagName });
            tag = { id: newTagId, name: tagName };
          }
          await trx("BookTag").insert({ book_id: bookId, tag_id: tag.id });
        }

        if (infoMetadata.series && infoMetadata.series.length > 0) {
          const seriesName = infoMetadata.series[0].name;
          let series = await trx("Series").where("name", seriesName).first();
          if (!series) {
            const [newSeriesId] = await trx("Series").insert({
              name: seriesName,
            });
            series = { id: newSeriesId, name: seriesName };
          }
          await trx("BookSeries").insert({
            book_id: bookId,
            series_id: series.id,
          });
        }

        // 썸네일 생성 필요 여부 결정
        const currentBookInDb = await trx("Book").where("id", bookId).first();
        if (!currentBookInDb?.cover_path) {
          shouldGenerateThumbnail = true;
        } else {
          try {
            await fs.access(currentBookInDb.cover_path);
          } catch {
            shouldGenerateThumbnail = true;
            console.warn(
              `[Main] 기존 썸네일 파일을 찾을 수 없어 재생성합니다: Book ID ${bookId}`,
            );
          }
        }
      }); // 배치 트랜잭션 종료

      // 단일 파일 스캔 후 썸네일 생성 및 DB 업데이트
      if (shouldGenerateThumbnail && bookId) {
        const result = await generateThumbnailForBook(bookId);
        if (result) {
          await db("Book")
            .where("id", result.bookId)
            .update({ cover_path: result.thumbnailPath });
        }
      }
    }

    broadcastBooksUpdated();
  } catch (error) {
    console.error(`[Main] 파일 스캔 오류 ${filePath}:`, error);
  }
}

export const handleRescanLibraryFolder = async (folderPath: string) => {
  try {
    const { added, updated, deleted, offline } =
      await scanDirectory(folderPath);

    // 폴더 접근 불가로 오프라인 처리된 경우 썸네일 생성 생략
    // (소스 파일이 없어 실패만 반복하므로)
    if (offline) {
      // 이번에 전환된 수가 아닌 현재 오프라인 상태인 전체 권수를 집계 (재스캔 반복 시에도 정확)
      const offlineTotalResult = await db("Book")
        .where(whereUnderPath("path", folderPath))
        .where("is_offline", true)
        .count("* as count")
        .first();
      const offlineCount = offlineTotalResult
        ? (offlineTotalResult.count as number)
        : 0;
      console.log(
        `[Main] ${folderPath} 접근 불가 — ${offlineCount}권 오프라인 처리`,
      );
      return {
        success: true,
        added,
        updated,
        deleted,
        offline: true,
        offlineCount,
      };
    }

    const books = await db("Book")
      .select("id")
      .where(whereUnderPath("path", folderPath))
      .and.where("cover_path", null);
    const thumbnailQueue = new PQueue({ concurrency: os.cpus().length });
    await thumbnailQueue.addAll(
      books.map((book) => () => handleGenerateThumbnail(book.id)),
    );
    console.log(
      `[Main] ${folderPath}에 대한 재스캔 완료: 추가 ${added}, 업데이트 ${updated}, 삭제 ${deleted}`,
    );
    // 목록 화면은 이 신호로만 다시 읽는다. 표지까지 만든 뒤에 보낸다
    broadcastBooksUpdated();
    return { success: true, added, updated, deleted, offline: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`${folderPath} 폴더 재스캔 오류:`, error);
    return { success: false, error: message };
  }
};

export const handleRescanBookMetadata = async (bookId: number) => {
  try {
    const book = await db("Book").where("id", bookId).first();
    if (!book) {
      return { success: false, error: "책을 찾을 수 없습니다." };
    }
    // scanFile은 경로가 없어도 오류를 삼키므로 여기서 걸러야 거짓 성공이 안 난다
    if (!(await isPathAccessible(book.path))) {
      return {
        success: false,
        error:
          "책 파일이나 폴더를 찾을 수 없습니다. 이름을 바꿨다면 라이브러리 폴더를 다시 스캔해 주세요.",
      };
    }

    await scanFile(book.path);
    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[Main] 책 메타데이터 재스캔 오류 (ID: ${bookId}):`, error);
    return { success: false, error: message };
  }
};

export function registerDirectoryHandlers() {
  ipcMain.handle("add-books-from-directory", (_event) =>
    handleAddBooksFromDirectory(),
  );
  ipcMain.handle("select-folder", (_event) => handleSelectFolder());
  ipcMain.handle("rescan-library-folder", (_event, folderPath) =>
    handleRescanLibraryFolder(folderPath),
  );
  ipcMain.handle("rescan-book-metadata", (_event, bookId: number) =>
    handleRescanBookMetadata(bookId),
  );
}
