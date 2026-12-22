import fs from "fs/promises";
import db from "../../db/index.js";
import { broadcast } from "../../utils/broadcast.js";
import { whereUnderPath } from "../../utils/libraryPath.js";
import { isSystemFolder } from "../../utils/systemFolders.js";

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

/**
 * 스캔 결과로 책을 지워도 되는 상태인지.
 *
 * 책이 있던 폴더가 텅 비어 있으면 연결이 끊긴 것으로 본다. Docker는 볼륨 경로가 틀려도
 * 빈 폴더를 만들어 붙이고, 마운트가 풀린 자리도 빈 폴더로 남아서 접근 자체는 성공한다.
 */
export async function isLibraryRootReady(dirPath: string): Promise<boolean> {
  let names: string[];
  try {
    names = await fs.readdir(dirPath);
  } catch {
    return false;
  }
  if (names.some((name) => !isSystemFolder(name))) return true;
  const book = await db("Book")
    .select("id")
    .where(whereUnderPath("path", dirPath))
    .first();
  return !book;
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
  if (count > 0) broadcast("books-updated");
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
  if (count > 0) broadcast("books-updated");
  return count;
}
