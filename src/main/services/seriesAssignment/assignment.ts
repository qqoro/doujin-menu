import type { Knex } from "knex";
import db from "../../db/index.js";
import type { Book } from "../../db/types.js";
import { detectSeriesForBook } from "../seriesDetection/seriesDetector.js";
import type {
  DetectionOptions,
  SeriesCandidate,
} from "../seriesDetection/types.js";

type AggregatedBookRow = Record<string, unknown> & {
  artists?: string | null;
  tags?: string | null;
};

const toDetectionBook = (row: AggregatedBookRow): Book =>
  ({
    ...row,
    artists: row.artists
      ? row.artists.split(",").map((name) => ({ id: 0, name }))
      : [],
    tags: row.tags
      ? row.tags.split(",").map((name) => ({ id: 0, name, color: null }))
      : [],
  }) as Book;

/**
 * 시리즈 감지기가 쓰는 형태(작가·태그 이름 포함)로 책을 읽는다.
 * `scope`로 대상을 좁히지 않으면 전체 책을 읽는다.
 */
export async function loadDetectionBooks(
  scope?: (query: Knex.QueryBuilder) => void,
): Promise<Book[]> {
  const query = db("Book")
    .select(
      "Book.*",
      db.raw("GROUP_CONCAT(DISTINCT Artist.name) as artists"),
      db.raw("GROUP_CONCAT(DISTINCT Tag.name) as tags"),
    )
    .leftJoin("BookArtist", "Book.id", "BookArtist.book_id")
    .leftJoin("Artist", "BookArtist.artist_id", "Artist.id")
    .leftJoin("BookTag", "Book.id", "BookTag.book_id")
    .leftJoin("Tag", "BookTag.tag_id", "Tag.id")
    .groupBy("Book.id");
  scope?.(query);
  return ((await query) as AggregatedBookRow[]).map(toDetectionBook);
}

/** 시리즈 맨 뒤에 붙일 순서 번호 */
export async function nextSeriesOrderIndex(seriesId: number): Promise<number> {
  const row = (await db("Book")
    .where("series_collection_id", seriesId)
    .max("series_order_index as max")
    .first()) as { max: number | null } | undefined;
  return (row?.max || 0) + 1;
}

export async function appendBookToSeries(
  bookId: number,
  seriesId: number,
): Promise<void> {
  await db("Book")
    .where("id", bookId)
    .update({
      series_collection_id: seriesId,
      series_order_index: await nextSeriesOrderIndex(seriesId),
    });
}

/** 감지된 묶음을 자동 생성 시리즈로 저장하고 그 id를 돌려준다 */
export async function createSeriesFromCandidate(
  candidate: SeriesCandidate,
): Promise<number> {
  return db.transaction(async (trx) => {
    const [seriesId] = await trx("SeriesCollection").insert({
      name: candidate.seriesName,
      confidence_score: candidate.confidence,
      is_auto_generated: true,
      is_manually_edited: false,
      created_at: trx.fn.now(),
      updated_at: trx.fn.now(),
    });

    for (const bookWithScore of candidate.books) {
      await trx("Book").where("id", bookWithScore.book.id).update({
        series_collection_id: seriesId,
        series_order_index: bookWithScore.orderIndex,
      });
    }
    return seriesId;
  });
}

/**
 * 대상 책과 후보 책들에서 시리즈를 감지해 저장한다.
 * 감지되지 않았거나 권수가 `minBooks`에 못 미치면 null이다.
 */
export async function detectAndCreateSeries(
  targetBook: Book,
  others: Book[],
  options: Partial<DetectionOptions> & { minBooks: number },
): Promise<number | null> {
  const candidate = await detectSeriesForBook(targetBook, others, options);
  if (!candidate || candidate.books.length < options.minBooks) return null;
  return createSeriesFromCandidate(candidate);
}
