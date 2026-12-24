import type { Knex } from "knex";

/**
 * 사라진 책의 기록 보관과 복원.
 *
 * 읽던 페이지·즐겨찾기·별점·열람 기록은 책 행에 묶여 있어서, 경로가 사라져 행이
 * 지워지면 함께 없어진다. 지우기 전에 내용 지문을 키로 따로 맡아 두었다가, 같은
 * 지문의 책이 어느 폴더로든 다시 들어오면 돌려준다.
 */

const CHUNK_SIZE = 500;

const STATE_COLUMNS = [
  "id",
  "fingerprint",
  "hitomi_id",
  "page_count",
  "current_page",
  "last_read_at",
  "is_favorite",
  "rating",
  "added_at",
  "series_collection_id",
  "series_order_index",
] as const;

interface BookState {
  id: number;
  fingerprint: string | null;
  hitomi_id: string | null;
  page_count: number | null;
  current_page: number | null;
  last_read_at: string | null;
  is_favorite: boolean | number;
  rating: number | null;
  added_at: string | null;
  series_collection_id: number | null;
  series_order_index: number | null;
}

interface ArchiveRow {
  id: number;
  current_page: number | null;
  last_read_at: string | null;
  is_favorite: boolean | number;
  rating: number;
  added_at: string | null;
  series_collection_id: number | null;
  series_order_index: number | null;
}

/** 복원할 것이 있는 책인가. 손댄 적 없는 책은 흔적 없이 지워도 잃는 것이 없다 */
function isTouched(book: BookState, hasHistory: boolean): boolean {
  return (
    hasHistory ||
    book.last_read_at != null ||
    (book.current_page ?? 0) > 0 ||
    Boolean(book.is_favorite) ||
    (book.rating ?? 0) > 0
  );
}

function chunked<T>(items: readonly T[]): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    chunks.push(items.slice(i, i + CHUNK_SIZE));
  }
  return chunks;
}

async function booksWithHistory(
  trx: Knex.Transaction,
  bookIds: readonly number[],
): Promise<Set<number>> {
  const rows: { book_id: number }[] = await trx("BookHistory")
    .distinct("book_id")
    .whereIn("book_id", bookIds);
  return new Set(rows.map((row) => row.book_id));
}

async function isManualSeries(
  trx: Knex.Transaction,
  seriesId: number | null,
): Promise<boolean> {
  if (seriesId == null) return false;
  const series = await trx("SeriesCollection")
    .where({ id: seriesId, is_manually_edited: true })
    .first("id");
  return Boolean(series);
}

/** 기록을 책 행에 써넣는다. 수동 시리즈는 그 시리즈가 아직 있을 때만 다시 넣는다 */
async function applyState(
  trx: Knex.Transaction,
  target: BookState,
  state: Omit<ArchiveRow, "id">,
): Promise<void> {
  const patch: Record<string, unknown> = {
    current_page: Math.min(state.current_page ?? 0, target.page_count ?? 0),
    last_read_at: state.last_read_at,
    is_favorite: Boolean(state.is_favorite),
    rating: state.rating,
  };
  // 옮긴 날 책들이 "추가일순" 맨 위로 몰리지 않게 원래 추가일을 되살린다
  if (state.added_at != null) patch.added_at = state.added_at;

  if (
    (await isManualSeries(trx, state.series_collection_id)) &&
    !(await isManualSeries(trx, target.series_collection_id))
  ) {
    patch.series_collection_id = state.series_collection_id;
    patch.series_order_index = state.series_order_index;
  }

  await trx("Book").where("id", target.id).update(patch);
}

/**
 * 같은 지문의 책이 손대지 않은 채로 라이브러리에 남아 있으면 그 책을 돌려준다.
 *
 * 다른 라이브러리 폴더로 옮긴 책은 새 폴더가 먼저 스캔되면 새 행이 먼저 생기고
 * 옛 행은 그 뒤에야 사라진다. 이때 보관만 하면 기록이 보관함에 갇힌다.
 */
async function findHeir(
  trx: Knex.Transaction,
  fingerprint: string,
  leaving: ReadonlySet<number>,
): Promise<BookState | null> {
  const candidates: BookState[] = await trx("Book")
    .select(STATE_COLUMNS)
    .where("fingerprint", fingerprint)
    .orderBy("id");
  const alive = candidates.filter((book) => !leaving.has(book.id));
  if (alive.length === 0) return null;
  const withHistory = await booksWithHistory(
    trx,
    alive.map((book) => book.id),
  );
  return (
    alive.find((book) => !isTouched(book, withHistory.has(book.id))) ?? null
  );
}

/**
 * 곧 지워질 책들의 기록을 맡아 둔다. 책 행을 지우기 전에 같은 트랜잭션에서 부른다.
 *
 * 지문이 없는 책과 손댄 적 없는 책은 넘어간다. 앱에서 직접 삭제한 책에는 부르지
 * 않는다 — 직접 지운 책의 기록은 잊는다.
 */
export async function archiveBooks(
  trx: Knex.Transaction,
  bookIds: readonly number[],
): Promise<void> {
  const leaving = new Set(bookIds);

  for (const ids of chunked(bookIds)) {
    const books: BookState[] = await trx("Book")
      .select(STATE_COLUMNS)
      .whereIn("id", ids)
      .whereNotNull("fingerprint");
    const withHistory = await booksWithHistory(trx, ids);

    for (const book of books) {
      if (!isTouched(book, withHistory.has(book.id))) continue;

      const state = {
        current_page: book.current_page,
        last_read_at: book.last_read_at,
        is_favorite: Boolean(book.is_favorite),
        rating: book.rating ?? 0,
        added_at: book.added_at,
        series_collection_id: (await isManualSeries(
          trx,
          book.series_collection_id,
        ))
          ? book.series_collection_id
          : null,
        series_order_index: book.series_order_index,
      };

      const heir = await findHeir(trx, book.fingerprint!, leaving);
      if (heir) {
        await applyState(trx, heir, state);
        await trx("BookHistory")
          .where("book_id", book.id)
          .update({ book_id: heir.id });
        continue;
      }

      const [archiveId] = await trx("BookArchive").insert({
        ...state,
        fingerprint: book.fingerprint,
        hitomi_id: book.hitomi_id || null,
      });
      const history: { viewed_at: string }[] = await trx("BookHistory")
        .select("viewed_at")
        .where("book_id", book.id);
      for (const rows of chunked(history)) {
        await trx("BookArchiveHistory").insert(
          rows.map(({ viewed_at }) => ({ archive_id: archiveId, viewed_at })),
        );
      }
      await trx("BookHistory").where("book_id", book.id).del();
    }
  }
}

/**
 * 지문이 같은 보관 기록을 찾고, 없으면 hitomi id로 찾는다.
 *
 * hitomi id는 같은 갤러리를 다시 받아 인코딩이 달라진 경우를 받친다. 지문과 달리
 * 내용이 같다는 보장이 없어서 후보가 정확히 하나일 때만 쓴다.
 */
async function findArchive(
  trx: Knex.Transaction,
  book: BookState,
): Promise<ArchiveRow | null> {
  const byFingerprint: ArchiveRow[] = await trx("BookArchive")
    .where("fingerprint", book.fingerprint)
    .orderByRaw("last_read_at IS NULL, last_read_at DESC, id DESC")
    .limit(1);
  if (byFingerprint.length > 0) return byFingerprint[0];

  if (!book.hitomi_id) return null;
  const byHitomi: ArchiveRow[] = await trx("BookArchive")
    .where("hitomi_id", book.hitomi_id)
    .limit(2);
  return byHitomi.length === 1 ? byHitomi[0] : null;
}

/**
 * 새로 들어온 책에 보관해 둔 기록을 돌려준다. 쓴 보관 기록은 지운다.
 *
 * 이미 손댄 책은 건드리지 않는다. 지문이 없는 책은 판단할 수 없어 넘어간다.
 * @returns 기록을 돌려받은 책의 id
 */
export async function restoreArchivedBooks(
  trx: Knex.Transaction,
  bookIds: readonly number[],
): Promise<number[]> {
  const restored: number[] = [];
  if (bookIds.length === 0) return restored;
  // 보관함이 비어 있으면 책마다 조회할 필요가 없다. 대부분의 스캔이 여기서 끝난다
  if (!(await trx("BookArchive").first("id"))) return restored;

  for (const ids of chunked(bookIds)) {
    const books: BookState[] = await trx("Book")
      .select(STATE_COLUMNS)
      .whereIn("id", ids)
      .whereNotNull("fingerprint");
    const withHistory = await booksWithHistory(trx, ids);

    for (const book of books) {
      if (isTouched(book, withHistory.has(book.id))) continue;
      const archive = await findArchive(trx, book);
      if (!archive) continue;

      await applyState(trx, book, archive);
      const history: { viewed_at: string }[] = await trx("BookArchiveHistory")
        .select("viewed_at")
        .where("archive_id", archive.id);
      for (const rows of chunked(history)) {
        await trx("BookHistory").insert(
          rows.map(({ viewed_at }) => ({ book_id: book.id, viewed_at })),
        );
      }
      await trx("BookArchiveHistory").where("archive_id", archive.id).del();
      await trx("BookArchive").where("id", archive.id).del();
      restored.push(book.id);
    }
  }
  return restored;
}

/** 열람 기록 전체 삭제에 맞춰 보관해 둔 열람 기록도 지운다 */
export async function clearArchivedHistory(
  trx: Knex.Transaction,
): Promise<void> {
  await trx("BookArchiveHistory").del();
  await trx("BookArchive").update({ last_read_at: null });
  await trx("BookArchive")
    .where("is_favorite", false)
    .where("rating", 0)
    .where((query) => {
      query.whereNull("current_page").orWhere("current_page", 0);
    })
    .del();
}
