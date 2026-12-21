import os from "os";
import PQueue from "p-queue";
import db from "../../db/index.js";
import { generateThumbnailForBook } from "../../handlers/thumbnailHandler.js";
import { log as console } from "../../platform/index.js";
import { whereUnderPath } from "../../utils/libraryPath.js";
import type { ScanProgress } from "./scanProgress.js";

const SAVE_CHUNK_SIZE = 100;

interface GeneratedThumbnail {
  bookId: number;
  thumbnailPath: string;
  hash?: string;
}

export async function saveThumbnails(thumbnails: GeneratedThumbnail[]) {
  if (thumbnails.length === 0) return;
  await db.transaction(async (trx) => {
    for (const { bookId, thumbnailPath, hash } of thumbnails) {
      await trx("Book")
        .where("id", bookId)
        .update({ cover_path: thumbnailPath, cover_hash: hash });
    }
  });
}

// 오프라인 책은 원본을 읽을 수 없어 시도해도 실패만 한다
async function coverlessBookIds(directoryPath: string): Promise<number[]> {
  const rows = await db("Book")
    .select("id")
    .where(whereUnderPath("path", directoryPath))
    .whereNull("cover_path")
    .where("is_offline", false);
  return rows.map((row) => row.id);
}

/**
 * 이번 스캔에서 표지가 필요해진 책과, 폴더 안에 표지가 비어 있는 책의 썸네일을 만든다.
 * 뒤쪽은 지난 스캔에서 실패한 책을 다시 시도하는 몫이다.
 */
export async function generateThumbnails(
  directoryPath: string,
  changedBookIds: number[],
  progress: ScanProgress,
) {
  const bookIds = [
    ...new Set([...changedBookIds, ...(await coverlessBookIds(directoryPath))]),
  ];
  if (bookIds.length === 0) return;
  console.log(
    `[Main] 스캔 후 ${bookIds.length}권의 책에 대한 썸네일 생성 중...`,
  );

  let done = 0;
  const reportOne = () => {
    done++;
    progress.report("thumbnails", {
      progress: Math.round((done / bookIds.length) * 100),
      currentFile: `썸네일 생성 중 (${done}/${bookIds.length})`,
    });
  };

  const pending: GeneratedThumbnail[] = [];
  const savePending = async () => {
    // 저장하는 동안 다른 작업이 끝낸 썸네일이 섞이지 않게 먼저 떼어 낸다
    await saveThumbnails(pending.splice(0));
  };

  // 썸네일 앞단(ZIP 열기·커버 추출)에는 워커 풀 같은 제한이 없어 여기서 동시 실행 수를 묶는다
  const queue = new PQueue({ concurrency: os.cpus().length });
  for (const bookId of bookIds) {
    queue.add(async () => {
      const result = await generateThumbnailForBook(bookId);
      if (result) {
        pending.push(result);
        if (pending.length >= SAVE_CHUNK_SIZE) await savePending();
      }
      reportOne();
    });
  }
  await queue.onIdle();
  await savePending();
  console.log(`[Main] 스캔 후 썸네일 생성 및 업데이트 완료.`);
}
