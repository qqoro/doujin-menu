import type { Knex } from "knex";
import {
  groupSeries,
  type GroupingBook,
  type GroupingOptions,
  type SeriesGroup,
} from "../seriesDetection/seriesGrouping.js";

// 워커와 메인 프로세스가 각자의 연결로 부르므로 db를 인자로 받는다

export interface AssignmentResult {
  /** 새로 만든 시리즈 수 */
  created: number;
  /** 책·순서·이름·등급 중 하나라도 바뀐 기존 시리즈 수 */
  updated: number;
  /** 더는 묶이지 않아 지운 시리즈 수 */
  removed: number;
}

interface LoadedBook extends GroupingBook {
  seriesId: number | null;
}

async function loadBooks(
  db: Knex,
  scope: (query: Knex.QueryBuilder) => void = () => {},
): Promise<LoadedBook[]> {
  const rows: { id: number; title: string; seriesId: number | null }[] =
    await db("Book")
      .select("id", "title", "series_collection_id as seriesId")
      .modify(scope);
  const links: { bookId: number; name: string }[] = await db("BookArtist")
    .join("Artist", "Artist.id", "BookArtist.artist_id")
    .select("BookArtist.book_id as bookId", "Artist.name as name");

  const books = new Map<number, LoadedBook>(
    rows.map((row) => [
      row.id,
      { ...row, title: row.title ?? "", artists: [] },
    ]),
  );
  for (const { bookId, name } of links) books.get(bookId)?.artists.push(name);
  return [...books.values()];
}

async function createSeries(
  trx: Knex.Transaction,
  { name, grade, bookIds }: SeriesGroup,
): Promise<void> {
  const [seriesId] = await trx("SeriesCollection").insert({
    name,
    match_grade: grade,
    is_auto_generated: true,
    is_manually_edited: false,
    created_at: trx.fn.now(),
    updated_at: trx.fn.now(),
  });
  await writeOrder(trx, seriesId, bookIds);
}

async function writeOrder(
  trx: Knex.Transaction,
  seriesId: number,
  bookIds: number[],
): Promise<void> {
  for (const [index, bookId] of bookIds.entries()) {
    await trx("Book")
      .where("id", bookId)
      .update({
        series_collection_id: seriesId,
        series_order_index: index + 1,
      });
  }
}

interface StoredSeries {
  id: number;
  name: string;
  grade: string | null;
  books: { id: number; order: number | null }[];
}

const isAutoSeries = { is_auto_generated: true, is_manually_edited: false };

async function loadAutoSeries(db: Knex): Promise<Map<number, StoredSeries>> {
  const rows: Omit<StoredSeries, "books">[] = await db("SeriesCollection")
    .where(isAutoSeries)
    .select("id", "name", "match_grade as grade");
  const series = new Map<number, StoredSeries>(
    rows.map((row) => [row.id, { ...row, books: [] }]),
  );
  const books: { id: number; order: number | null; seriesId: number }[] =
    await db("Book")
      .whereNotNull("series_collection_id")
      .orderBy("series_order_index")
      .select(
        "id",
        "series_order_index as order",
        "series_collection_id as seriesId",
      );
  for (const { id, order, seriesId } of books)
    series.get(seriesId)?.books.push({ id, order });
  return series;
}

/**
 * 묶음마다 이어받을 시리즈를 정한다. 겹치는 책이 많은 짝부터 맺고,
 * 시리즈 하나는 묶음 하나에만 넘긴다.
 */
const matchStoredSeries = (
  groups: SeriesGroup[],
  stored: Map<number, StoredSeries>,
): Map<SeriesGroup, StoredSeries> => {
  const seriesOfBook = new Map<number, StoredSeries>();
  for (const series of stored.values())
    for (const { id } of series.books) seriesOfBook.set(id, series);

  const pairs = groups.flatMap((group) => {
    const shared = new Map<StoredSeries, number>();
    for (const bookId of group.bookIds) {
      const series = seriesOfBook.get(bookId);
      if (series) shared.set(series, (shared.get(series) ?? 0) + 1);
    }
    return [...shared].map(([series, count]) => ({ group, series, count }));
  });
  pairs.sort((a, b) => b.count - a.count || a.series.id - b.series.id);

  const matches = new Map<SeriesGroup, StoredSeries>();
  const taken = new Set<StoredSeries>();
  for (const { group, series } of pairs) {
    if (matches.has(group) || taken.has(series)) continue;
    matches.set(group, series);
    taken.add(series);
  }
  return matches;
};

const isUnchanged = (
  { name, grade, bookIds }: SeriesGroup,
  stored: StoredSeries,
): boolean =>
  stored.name === name &&
  stored.grade === grade &&
  stored.books.length === bookIds.length &&
  stored.books.every(
    ({ id, order }, index) => id === bookIds[index] && order === index + 1,
  );

/**
 * 자동 시리즈를 처음부터 다시 묶고, 저장된 것과 달라진 시리즈만 고친다.
 * 수동 시리즈와 그 책은 건드리지 않는다.
 */
export async function rebuildAutoSeries(
  db: Knex,
  options: GroupingOptions,
): Promise<AssignmentResult> {
  // 묶는 동안 쓰기 잠금을 잡지 않도록 계산을 트랜잭션 밖에서 끝낸다
  const books = await loadBooks(db, (query) => {
    query
      .whereNull("series_collection_id")
      .orWhereIn("series_collection_id", (sub: Knex.QueryBuilder) => {
        sub.from("SeriesCollection").where(isAutoSeries).select("id");
      });
  });
  const groups = groupSeries(books, options);

  return db.transaction(async (trx) => {
    const result: AssignmentResult = { created: 0, updated: 0, removed: 0 };
    const stored = await loadAutoSeries(trx);
    const matches = matchStoredSeries(groups, stored);
    const grouped = new Set(groups.flatMap(({ bookIds }) => bookIds));
    const kept = new Set(matches.values());
    for (const series of stored.values()) {
      for (const { id } of series.books) {
        if (grouped.has(id)) continue;
        await trx("Book")
          .where({ id })
          .update({ series_collection_id: null, series_order_index: null });
      }
      if (!kept.has(series)) {
        await trx("SeriesCollection").where("id", series.id).delete();
        result.removed++;
      }
    }

    for (const group of groups) {
      const series = matches.get(group);
      if (!series) {
        await createSeries(trx, group);
        result.created++;
        continue;
      }
      if (isUnchanged(group, series)) continue;
      await trx("SeriesCollection").where("id", series.id).update({
        name: group.name,
        match_grade: group.grade,
        updated_at: trx.fn.now(),
      });
      await writeOrder(trx, series.id, group.bookIds);
      result.updated++;
    }

    return result;
  });
}

/** 묶음에서 가장 많은 책이 이미 들어 있는 시리즈 */
const mainSeriesOf = (members: LoadedBook[]): number | null => {
  const counts = new Map<number, number>();
  for (const { seriesId } of members) {
    if (seriesId !== null)
      counts.set(seriesId, (counts.get(seriesId) ?? 0) + 1);
  }
  const [best] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return best?.[0] ?? null;
};

/**
 * 지금 순서를 지키면서 새 책을 끼워 넣는다.
 * 읽는 순서에서 바로 앞에 오는 책의 뒤에 둔다.
 */
const insertInOrder = (
  current: number[],
  readingOrder: number[],
  added: Set<number>,
): number[] => {
  const result = [...current];
  readingOrder.forEach((bookId, index) => {
    if (!added.has(bookId)) return;
    const before = readingOrder
      .slice(0, index)
      .reverse()
      .find((id) => result.includes(id));
    if (before !== undefined) {
      result.splice(result.indexOf(before) + 1, 0, bookId);
      return;
    }
    const after = readingOrder
      .slice(index + 1)
      .find((id) => result.includes(id));
    result.splice(
      after === undefined ? result.length : result.indexOf(after),
      0,
      bookId,
    );
  });
  return result;
};

/**
 * 막 들어온 책을 시리즈에 넣는다. 맞는 시리즈가 없으면 새로 만든다.
 *
 * 수동 시리즈에도 넣는다. 다만 전부터 미할당이던 책은 사용자가 시리즈에서 뺀
 * 것일 수 있어, 기존 시리즈에는 `bookIds`의 책만 넣는다.
 */
export async function assignNewBooks(
  db: Knex,
  bookIds: number[],
  options: GroupingOptions,
): Promise<AssignmentResult> {
  const result: AssignmentResult = { created: 0, updated: 0, removed: 0 };
  const books = new Map((await loadBooks(db)).map((book) => [book.id, book]));
  const incoming = new Set(
    bookIds.filter((id) => books.get(id)?.seriesId === null),
  );
  if (incoming.size === 0) return result;

  const groups = groupSeries([...books.values()], options).filter((group) =>
    group.bookIds.some((id) => incoming.has(id)),
  );
  if (groups.length === 0) return result;

  await db.transaction(async (trx) => {
    for (const group of groups) {
      const members = group.bookIds.map((id) => books.get(id)!);
      const seriesId = mainSeriesOf(members);
      if (seriesId === null) {
        await createSeries(trx, group);
        result.created++;
        continue;
      }

      const added = new Set(group.bookIds.filter((id) => incoming.has(id)));
      const current: number[] = await trx("Book")
        .where("series_collection_id", seriesId)
        .orderBy("series_order_index")
        .pluck("id");
      await writeOrder(
        trx,
        seriesId,
        insertInOrder(current, group.bookIds, added),
      );
      result.updated++;
    }
  });
  return result;
}

/** 시리즈 맨 뒤에 붙일 순서 번호 */
export async function nextSeriesOrderIndex(
  db: Knex,
  seriesId: number,
): Promise<number> {
  const row = (await db("Book")
    .where("series_collection_id", seriesId)
    .max("series_order_index as max")
    .first()) as { max: number | null } | undefined;
  return (row?.max || 0) + 1;
}
