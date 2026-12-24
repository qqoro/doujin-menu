import db from "../../db/index.js";
import { log } from "../../platform/index.js";
import { broadcast } from "../../utils/broadcast.js";
import { restoreArchivedBooks } from "../bookArchive/archive.js";
import { computeFingerprint } from "./fingerprint.js";

const BATCH_SIZE = 50;

let running: Promise<void> | null = null;
let rerunRequested = false;

async function fillOnce(): Promise<void> {
  // 이번 실행에서 못 읽은 책을 다시 집지 않게 id를 앞으로만 민다
  let lastId = 0;
  let restoredAny = false;

  for (;;) {
    const books: { id: number; path: string }[] = await db("Book")
      .select("id", "path")
      .whereNull("fingerprint")
      .where("is_offline", false)
      .where("id", ">", lastId)
      .orderBy("id")
      .limit(BATCH_SIZE);
    if (books.length === 0) break;
    lastId = books[books.length - 1].id;

    const computed: { id: number; fingerprint: string }[] = [];
    for (const book of books) {
      const fingerprint = await computeFingerprint(book.path);
      if (fingerprint) computed.push({ id: book.id, fingerprint });
    }
    if (computed.length === 0) continue;

    const restored = await db.transaction(async (trx) => {
      for (const { id, fingerprint } of computed) {
        await trx("Book").where("id", id).update({ fingerprint });
      }
      // 폴더 책은 지문이 여기서 처음 생기므로 보관해 둔 기록도 여기서 돌려준다
      return restoreArchivedBooks(
        trx,
        computed.map(({ id }) => id),
      );
    });
    if (restored.length > 0) restoredAny = true;
  }

  if (restoredAny) {
    broadcast("books-updated");
    broadcast("book-history-updated");
  }
}

/**
 * 지문이 비어 있는 책을 채운다. 화면에 드러내지 않는 작업이라 작업 슬롯을 쓰지 않는다.
 *
 * 지문은 책이 사라진 뒤에는 만들 수 없으므로, 살아 있을 때 미리 채워 둬야
 * 폴더를 옮기거나 제거했을 때 기록을 맡아 둘 수 있다.
 * 도는 중에 다시 부르면 끝난 뒤 한 번 더 돈다 — 그사이 스캔이 새 책을 넣었을 수 있다.
 */
export function fillMissingFingerprints(): Promise<void> {
  if (running) {
    rerunRequested = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        rerunRequested = false;
        await fillOnce();
      } while (rerunRequested);
    } catch (error) {
      log.error("[Main] 책 지문 채우기 실패:", error);
    } finally {
      running = null;
    }
  })();
  return running;
}
