import { ipcMain, shell } from "electron";
import fs from "fs/promises";
import type { Knex } from "knex";
import type { Book, FilterParams } from "../../types/ipc.js";
import db from "../db/index.js";
import { applySearchTerms } from "../services/bookSearch/searchConditions.js";
import { parseSearchQuery } from "../services/bookSearch/searchQuery.js";
import { READ_STATUS_CONDITIONS } from "../services/readStatus.js";
import { console } from "../main.js";
import {
  fileMtimeOrNull,
  sidecarPathFor,
} from "../services/bookInfo/infoFile.js";
import { broadcast } from "../utils/broadcast.js";
import { sortImageFiles } from "../utils/imageFiles.js";
import {
  SORTABLE_COLUMNS,
  applySortCursor,
  applySortOrder,
  normalizeSortBy,
  normalizeSortOrder,
  type SortableColumn,
} from "../services/bookOrder/sortCursor.js";
import { whereUnderPath } from "../utils/libraryPath.js";
import { getZipPageNames } from "../utils/zipPages.js";
import { store as configStore } from "./configHandler.js";

const createKoreanRegexp = () => /^.+\|\s?(.+)$/;

// 한국어 우선 제목 설정이 활성화된 경우 "영어 | 한글" 형식에서 한글 부분만 추출
export function extractKoreanTitle(
  title: string,
  prioritizeKorean: boolean,
): string {
  if (!prioritizeKorean) return title;
  const match = createKoreanRegexp().exec(title);
  return match?.[1]?.trim() ?? title;
}

/**
 * 책 하나에 딸린 관계 이름들을 한 줄로 모으는 조인·집계.
 *
 * 화면 표시용이라 필터 조건은 이 컬럼을 보지 않는다(전부 Book 자체 컬럼이거나
 * 관계 테이블 EXISTS다). 그래서 조회 범위를 자른 뒤에 붙인다.
 *
 * 예외는 `sortBy=artists`/`groups`뿐이다. 정렬 기준이자 next/prev 커서 비교 값이라
 * 그때만 `buildFilteredQuery`가 해당 조인을 미리 붙인다.
 */
const withRelationAggregates = (query: Knex.QueryBuilder) =>
  query
    .leftJoin("BookArtist", "Book.id", "BookArtist.book_id")
    .leftJoin("Artist", "BookArtist.artist_id", "Artist.id")
    .leftJoin("BookTag", "Book.id", "BookTag.book_id")
    .leftJoin("Tag", "BookTag.tag_id", "Tag.id")
    .leftJoin("BookSeries", "Book.id", "BookSeries.book_id")
    .leftJoin("Series", "BookSeries.series_id", "Series.id")
    .leftJoin("BookGroup", "Book.id", "BookGroup.book_id")
    .leftJoin("Group", "BookGroup.group_id", "Group.id")
    .leftJoin("BookCharacter", "Book.id", "BookCharacter.book_id")
    .leftJoin("Character", "BookCharacter.character_id", "Character.id")
    .groupBy("Book.id");

/**
 * 확정된 책 id들에 대해서만 관계 이름을 모아 온다. 전체에 집계를 걸고 나서
 * 자르면 5만 권 기준 호출당 0.9초인데, 자른 뒤에 붙이면 0.002초다.
 */
async function fetchBookRelations(bookIds: number[]) {
  const relations = new Map<number, Record<string, string | null>>();
  if (bookIds.length === 0) return relations;

  const rows = await withRelationAggregates(
    db("Book")
      .select(
        "Book.id",
        db.raw("GROUP_CONCAT(DISTINCT Artist.name) as artists"),
        db.raw("GROUP_CONCAT(DISTINCT Tag.name) as tags"),
        db.raw("GROUP_CONCAT(DISTINCT Series.name) as series"),
        db.raw("GROUP_CONCAT(DISTINCT `Group`.name) as groups"),
        db.raw("GROUP_CONCAT(DISTINCT `Character`.name) as characters"),
      )
      .whereIn("Book.id", bookIds),
  );

  for (const row of rows) relations.set(row.id, row);
  return relations;
}

/** 관계 이름 문자열을 `[{ name }]` 배열로 편다 */
const toNameList = (value: string | null | undefined) =>
  value ? value.split(",").map((name: string) => ({ name })) : [];

/** `mapBooksToResponse`가 받는 최소 모양. 관계를 붙일 id와 치환할 제목만 있으면 된다 */
interface MappableBookRow {
  id: number;
  title: string;
}

type BookRelationFields = Pick<
  Book,
  "artists" | "tags" | "series" | "groups" | "characters"
>;

/**
 * DB 행에 관계 이름을 붙이고 제목을 응답용으로 치환한다.
 *
 * 제목 치환(`extractKoreanTitle`)은 응답 매핑 시점에만 일어난다. DB와 검색 조건은
 * 원본 제목을 그대로 쓰므로 영어 제목으로도 계속 검색된다.
 */
export async function mapBooksToResponse<T extends MappableBookRow>(
  rows: T[],
): Promise<(T & BookRelationFields)[]> {
  const prioritizeKoreanTitles = configStore.get(
    "prioritizeKoreanTitles",
    false,
  );
  const relations = await fetchBookRelations(rows.map((row) => row.id));

  return rows.map((row) => {
    const related = relations.get(row.id);
    return {
      ...row,
      title: extractKoreanTitle(row.title, prioritizeKoreanTitles),
      artists: toNameList(related?.artists),
      tags: toNameList(related?.tags),
      series: toNameList(related?.series),
      groups: toNameList(related?.groups),
      characters: toNameList(related?.characters),
    };
  });
}

/**
 * 이름을 집계해 정렬하는 기준. 해당 관계 조인 하나만 붙이므로 나머지 조인과
 * 집계는 그대로 빠진다.
 */
const AGGREGATE_SORT_JOINS = {
  artists: { join: "BookArtist", fk: "artist_id", table: "Artist" },
  groups: { join: "BookGroup", fk: "group_id", table: "Group" },
} as const;

type AggregateSortColumn = keyof typeof AGGREGATE_SORT_JOINS;

export const aggregateSortColumn = (
  sortBy: unknown,
): AggregateSortColumn | undefined =>
  typeof sortBy === "string" && sortBy in AGGREGATE_SORT_JOINS
    ? (sortBy as AggregateSortColumn)
    : undefined;

/**
 * @param aggregate `sub.artists`/`sub.groups`(이름 집계)를 정렬·커서 비교에 쓸 때만 준다.
 */
function buildFilteredQuery(
  filter: FilterParams | null,
  { aggregate }: { aggregate?: AggregateSortColumn } = {},
) {
  const {
    searchQuery = "",
    readStatus = [],
    isFavorite = false,
    libraryPath = [],
    offlineStatus = "all",
    unassignedOnly = false,
    excludeSeriesId,
  } = filter || {};

  // 별칭을 `sub`로 유지해 아래 조건들과 호출부의 `sub.xxx` 참조를 그대로 쓴다.
  const aggregateJoin = aggregate
    ? { column: aggregate, ...AGGREGATE_SORT_JOINS[aggregate] }
    : null;
  const mainQuery = aggregateJoin
    ? db(
        db("Book")
          .select(
            "Book.*",
            db.raw("GROUP_CONCAT(DISTINCT ??) as ??", [
              `${aggregateJoin.table}.name`,
              aggregateJoin.column,
            ]),
          )
          .leftJoin(
            aggregateJoin.join,
            "Book.id",
            `${aggregateJoin.join}.book_id`,
          )
          .leftJoin(
            aggregateJoin.table,
            `${aggregateJoin.join}.${aggregateJoin.fk}`,
            `${aggregateJoin.table}.id`,
          )
          .groupBy("Book.id")
          .as("sub"),
      )
    : db("Book as sub");

  // 폴더를 여러 개 고르면 그중 하나에만 속해도 나온다
  if (libraryPath.length > 0) {
    mainQuery.where((builder) => {
      for (const path of libraryPath) {
        builder.orWhere(whereUnderPath("sub.path", path));
      }
    });
  }

  if (searchQuery) {
    applySearchTerms(mainQuery, parseSearchQuery(searchQuery));
  }

  applyStatusFilters(mainQuery, {
    readStatus,
    isFavorite,
    offlineStatus,
    unassignedOnly,
    excludeSeriesId,
  });

  return mainQuery;
}

function applyStatusFilters(
  mainQuery: Knex.QueryBuilder,
  {
    readStatus,
    isFavorite,
    offlineStatus,
    unassignedOnly,
    excludeSeriesId,
  }: Required<
    Pick<
      FilterParams,
      "readStatus" | "isFavorite" | "offlineStatus" | "unassignedOnly"
    >
  > &
    Pick<FilterParams, "excludeSeriesId">,
) {
  // 여러 구간을 고르면 합집합이 된다. 세 개를 다 고르면 조건이 없는 것과 같다
  const readStatusConditions = readStatus
    .map((status) => READ_STATUS_CONDITIONS[status])
    .filter(Boolean);
  if (readStatusConditions.length > 0) {
    mainQuery.whereRaw(`(${readStatusConditions.join(" OR ")})`);
  }

  if (isFavorite) {
    mainQuery.where("sub.is_favorite", true);
  }

  // 오프라인 상태 필터 (외장하드 분리 등으로 접근 불가한 책)
  if (offlineStatus === "online") {
    mainQuery.where("sub.is_offline", false);
  } else if (offlineStatus === "offline") {
    mainQuery.where("sub.is_offline", true);
  }

  if (unassignedOnly) {
    mainQuery.whereNull("sub.series_collection_id");
  }

  // `!=`만 쓰면 NULL(시리즈 없는 책)까지 빠진다
  if (excludeSeriesId !== undefined) {
    mainQuery.where((builder) =>
      builder
        .whereNull("sub.series_collection_id")
        .orWhereNot("sub.series_collection_id", excludeSeriesId),
    );
  }
}

// 시드 기반 결정적 셔플 해시식 생성 (설계: docs/superpowers/specs/2026-07-10-seeded-random-sort-design.md)
// h1 = ((id + seed) * 2654435761) % 2^32, h = (XOR(h1, h1 >> 16) * 2246822519) % 2^32
// SQLite에는 XOR 연산자가 없어 (a|b)-(a&b)로 에뮬레이션한다.
// 시드가 [0, 2^30) 범위의 정수가 아니면 null을 반환해 호출부가 RANDOM() 폴백을 타게 한다.
// 시드는 정수 검증을 통과한 값만 문자열에 삽입되므로 SQL 인젝션 위험이 없다.
export const seededShuffleOrderSql = (
  seed: unknown,
  idRef = "sub.id",
): string | null => {
  if (
    typeof seed !== "number" ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed >= 2 ** 30
  ) {
    return null;
  }
  const h1 = `((${idRef} + ${seed}) * 2654435761) % 4294967296`;
  return `((((${h1}) | ((${h1}) >> 16)) - ((${h1}) & ((${h1}) >> 16))) * 2246822519) % 4294967296`;
};

export {
  SORTABLE_COLUMNS,
  normalizeSortBy,
  normalizeSortOrder,
  type SortableColumn,
};

export const handleGetBooks = async (
  params: FilterParams & {
    pageParam?: number;
    pageSize?: number;
    /**
     * 총 건수 계산을 건너뛴다. 가상 스크롤은 목록당 한 번만 총 건수가 필요한데
     * 청크마다 다시 세면 5만 권 기준 호출당 0.02~0.17초를 버린다.
     * 켜면 `totalCount`와 `hasNextPage`가 `undefined`가 된다.
     */
    skipCount?: boolean;
  },
) => {
  const { pageParam = 0, pageSize = 50, skipCount = false } = params;
  const sortBy = normalizeSortBy(params.sortBy);
  const sortOrder = normalizeSortOrder(params.sortOrder);

  // 작가·그룹 정렬만 집계 컬럼을 정렬 기준으로 쓴다
  const mainQuery = buildFilteredQuery(params, {
    aggregate: aggregateSortColumn(sortBy),
  });

  // 3. 필터가 적용된 상태에서 전체 카운트 계산
  // 정렬·자르기를 붙이기 전에 clone해야 한다
  const totalCount = skipCount
    ? undefined
    : Number((await mainQuery.clone().count("* as count").first())?.count ?? 0);

  // 4. 정렬 및 페이지네이션 적용
  if (sortBy === "random") {
    const shuffleSql = seededShuffleOrderSql(params.randomSeed);
    if (shuffleSql) {
      // 시드 셔플: 같은 시드면 페이지네이션 간 순서가 유지된다 (중복/누락 방지)
      mainQuery.orderByRaw(`${shuffleSql}, sub.id`);
    } else {
      // 시드가 없으면 기존 완전 랜덤 정렬 (실질적으로 도달하지 않는 방어 경로)
      mainQuery.orderByRaw("RANDOM()");
    }
  } else {
    applySortOrder(mainQuery, sortBy, sortOrder);
  }
  mainQuery.offset(pageParam * pageSize).limit(pageSize);

  const books = await mainQuery;

  // 조회 범위가 확정된 뒤에 관계를 붙인다
  const formattedBooks = await mapBooksToResponse(books);

  return {
    data: formattedBooks,
    totalCount,
    hasNextPage:
      totalCount === undefined
        ? undefined
        : (pageParam + 1) * pageSize < totalCount,
    nextPage: pageParam + 1,
  };
};

export const handleGetBook = async (bookId: number) => {
  const book = await buildFilteredQuery({}).where("sub.id", bookId).first();

  if (!book) {
    return null;
  }

  const [formatted] = await mapBooksToResponse([book]);
  return formatted;
};

export const handleGetTags = async () => {
  return await db("Tag").select("*");
};

export const handleGetArtists = async () => {
  return await db("Artist").select("*");
};

export const handleGetSeries = async () => {
  return await db("Series").select("*");
};

export const handleGetGroups = async () => {
  return await db("Group").select("*");
};

export const handleGetCharacters = async () => {
  return await db("Character").select("*");
};

export const handleGetTypes = async () => {
  return await db("Book").distinct("type").whereNotNull("type").select("type");
};

export const handleGetLanguages = async () => {
  const languages = await db("Book")
    .distinct("language_name_english", "language_name_local")
    .whereNotNull("language_name_english")
    .orWhereNotNull("language_name_local")
    .select("language_name_english", "language_name_local");

  const uniqueLanguages = new Set<string>();
  languages.forEach(
    (lang: {
      language_name_english?: string;
      language_name_local?: string;
    }) => {
      if (lang.language_name_english)
        uniqueLanguages.add(lang.language_name_english);
      if (lang.language_name_local)
        uniqueLanguages.add(lang.language_name_local);
    },
  );
  return Array.from(uniqueLanguages).map((name) => ({ name }));
};

export const handleGetBookPagePaths = async (bookId: number) => {
  try {
    const book = await db("Book").where("id", bookId).first();

    if (!book || !book.path) {
      console.error(
        `[Main] Book not found or path missing for bookId: ${bookId}`,
      );
      return { success: false, error: "Book not found or path missing" };
    }

    const bookPath = book.path;

    const isDirectory = await fs
      .stat(bookPath)
      .then((stat) => stat.isDirectory())
      .catch(() => false);

    let pageCount: number;
    if (isDirectory) {
      pageCount = sortImageFiles(await fs.readdir(bookPath)).length;
    } else if (/\.(cbz|zip)$/i.test(bookPath)) {
      pageCount = (await getZipPageNames(bookPath)).length;
    } else {
      console.warn(
        `[Main] Unsupported book format for bookId: ${bookId}, path: ${bookPath}`,
      );
      return { success: false, error: "Unsupported book format" };
    }

    return {
      success: true,
      data: Array.from(
        { length: pageCount },
        (_, i) => `doujin-menu://${bookId}/${i}`,
      ),
      title: book.title,
      is_favorite: book.is_favorite,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[Main] Error getting book page paths for bookId ${bookId}:`,
      error,
    );
    return { success: false, error: message };
  }
};

export const handleUpdateBookCurrentPage = async ({
  bookId,
  currentPage,
}: {
  bookId: number;
  currentPage: number;
}) => {
  try {
    await db("Book")
      .where("id", bookId)
      .update({ current_page: currentPage, last_read_at: db.fn.now() });
    return { success: true };
  } catch (error) {
    console.error("Failed to update current page:", error);
    return { success: false, error };
  }
};

export const handleGetBookCurrentPage = async (bookId: number) => {
  try {
    const book = await db("Book").where("id", bookId).first();
    return { success: true, currentPage: book?.current_page || 1 };
  } catch (error) {
    console.error("Failed to get current page:", error);
    return { success: false, error };
  }
};

export const handleGetLibraryFolderStats = async (folderPath: string) => {
  try {
    const counted = await db("Book")
      .where(whereUnderPath("path", folderPath))
      .count("* as bookCount")
      .first();
    const scan = await db("LibraryFolderScan")
      .where("path", folderPath)
      .first("scanned_at");

    return {
      success: true,
      data: {
        bookCount: Number(counted?.bookCount ?? 0),
        lastScanned: (scan?.scanned_at as string | undefined) ?? null,
      },
    };
  } catch (error) {
    console.error(`Failed to get stats for folder ${folderPath}:`, error);
    return { success: false, error };
  }
};

type NeighborBook = { id: number; title: string };

/**
 * 그리드 순서에서 현재 책의 앞·뒤 책을 찾는다. 끝에 닿았으면 null이다.
 * `pickRandom`이면 순서와 상관없이 현재 책이 아닌 아무 책이나 고른다.
 */
async function findNeighborBook(
  currentBookId: number,
  filter: FilterParams | null,
  step: "next" | "prev",
  { excludeCompleted = false, pickRandom = false } = {},
): Promise<{ book: NeighborBook | null } | { error: string }> {
  const mainQuery = buildFilteredQuery(filter, {
    aggregate: aggregateSortColumn(filter?.sortBy),
  });

  if (excludeCompleted) {
    mainQuery.where((builder) =>
      builder
        .whereNull("sub.page_count")
        .orWhere("sub.page_count", 0)
        .orWhereNull("sub.current_page")
        .orWhereRaw("sub.current_page < sub.page_count"),
    );
  }

  const sortBy = normalizeSortBy(filter?.sortBy);
  const sortOrder = normalizeSortOrder(filter?.sortOrder);

  if (sortBy === "random" || pickRandom) {
    const shuffleSql = pickRandom
      ? null
      : seededShuffleOrderSql(filter?.randomSeed);

    // 시드가 없으면 순서를 재현할 수 없어 아무 책이나 고른다
    if (!shuffleSql) {
      const randomBook = await mainQuery
        .whereNot("sub.id", currentBookId)
        .orderByRaw("RANDOM()")
        .first();
      return { book: randomBook ?? null };
    }

    // 시드 랜덤에는 방향이 없어 sortOrder와 무관하게 해시 오름차순이 그리드 순서다
    const currentHashSql = seededShuffleOrderSql(
      filter?.randomSeed,
      "Book.id",
    )!;
    const forward = step === "next";
    const neighbor = await mainQuery
      .whereRaw(
        `(${shuffleSql}, sub.id) ${forward ? ">" : "<"} ((SELECT ${currentHashSql} FROM Book WHERE Book.id = ?), ?)`,
        [currentBookId, currentBookId],
      )
      .orderByRaw(
        forward ? `${shuffleSql}, sub.id` : `${shuffleSql} DESC, sub.id DESC`,
      )
      .first();
    return { book: neighbor ?? null };
  }

  const currentBook = await buildFilteredQuery(null, {
    aggregate: aggregateSortColumn(sortBy),
  })
    .where("sub.id", currentBookId)
    .first();
  if (!currentBook) {
    return { error: "Current book not found" };
  }

  // 다음 책은 그리드가 정렬된 방향으로, 이전 책은 그 반대로 한 칸 간다
  const followsGrid = step === "next";
  const toward = (sortOrder === "asc") === followsGrid ? "asc" : "desc";
  applySortCursor(mainQuery, {
    sortBy,
    currentValue: currentBook[sortBy],
    currentId: currentBookId,
    toward,
  });

  return { book: (await mainQuery.first()) ?? null };
}

export const handleGetNextBook = async ({
  currentBookId,
  mode,
  filter,
}: {
  currentBookId: number;
  mode: "next" | "random";
  filter: FilterParams | null;
}) => {
  try {
    const result = await findNeighborBook(currentBookId, filter, "next", {
      excludeCompleted: !!configStore.get("viewerExcludeCompleted"),
      pickRandom: mode === "random",
    });
    if ("error" in result) return { success: false, error: result.error };
    if (!result.book) return { success: true, nextBookId: null };
    return {
      success: true,
      nextBookId: result.book.id,
      nextBookTitle: result.book.title,
    };
  } catch (error) {
    console.error("Failed to get next book:", error);
    return { success: false, error: (error as Error).message };
  }
};

// 다 읽은 책 건너뛰기는 다음 책에만 적용한다
export const handleGetPrevBook = async ({
  currentBookId,
  filter,
}: {
  currentBookId: number;
  filter: FilterParams | null;
}) => {
  try {
    const result = await findNeighborBook(currentBookId, filter, "prev");
    if ("error" in result) return { success: false, error: result.error };
    if (!result.book) return { success: true, prevBookId: null };
    return {
      success: true,
      prevBookId: result.book.id,
      prevBookTitle: result.book.title,
    };
  } catch (error) {
    console.error("Failed to get previous book:", error);
    return { success: false, error: (error as Error).message };
  }
};

export const handleGetRandomBook = async (filter: FilterParams | null) => {
  try {
    // RANDOM()으로만 정렬하므로 작가 집계가 필요 없다
    const mainQuery = buildFilteredQuery(filter);

    const viewerExcludeCompleted = configStore.get("viewerExcludeCompleted");
    if (viewerExcludeCompleted) {
      mainQuery.where((builder) =>
        builder
          .whereNull("sub.page_count")
          .orWhere("sub.page_count", 0)
          .orWhereNull("sub.current_page")
          .orWhereRaw("sub.current_page < sub.page_count"),
      );
    }

    const randomBook = await mainQuery.orderByRaw("RANDOM()").first();
    if (randomBook) {
      return {
        success: true,
        bookId: randomBook.id,
        bookTitle: randomBook.title,
      };
    }
    return { success: false, error: "No books found in the library." };
  } catch (error) {
    console.error("Failed to get random book:", error);
    return { success: false, error };
  }
};

export const handleToggleBookFavorite = async ({
  bookId,
  isFavorite,
}: {
  bookId: number;
  isFavorite: boolean;
}) => {
  try {
    await db("Book").where("id", bookId).update({ is_favorite: isFavorite });
    return { success: true, is_favorite: isFavorite };
  } catch (error) {
    console.error(`Failed to toggle favorite for book ${bookId}:`, error);
    return { success: false, error };
  }
};

/** 별점은 0(미평가)~5 정수만 저장한다. 그 밖의 값은 렌더러 버그로 보고 잘라낸다 */
export const clampRating = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(5, Math.max(0, Math.round(value)));
};

export const handleSetBookRating = async ({
  bookId,
  rating,
}: {
  bookId: number;
  rating: number;
}) => {
  try {
    const next = clampRating(rating);
    await db("Book").where("id", bookId).update({ rating: next });
    return { success: true, rating: next };
  } catch (error) {
    console.error(`Failed to set rating for book ${bookId}:`, error);
    return { success: false, error };
  }
};

export const handleOpenBookFolder = async (bookPath: string) => {
  try {
    // shell.showItemInFolder는 파일 관리자에서 해당 항목을 보여줍니다.
    // 파일 경로를 제공하면 해당 파일이 선택(포커스)됩니다.
    shell.showItemInFolder(bookPath);
    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error showing item in folder ${bookPath}:`, error);
    return { success: false, error: message };
  }
};

export const handleAddBookHistory = async (bookId: number) => {
  try {
    // 읽음 기록 비활성화 시 건너뛰기
    if (!configStore.get("enableReadingHistory", true)) {
      return { success: true, skipped: true };
    }

    if (!bookId) {
      return { success: false, error: "Book ID is required." };
    }
    await db("BookHistory").insert({ book_id: bookId });

    // 뷰어가 별도 창일 수 있어 렌더러 쪽 무효화만으로는 메인 창 목록이 그대로 남는다
    broadcast("book-history-updated");

    return { success: true };
  } catch (error) {
    console.error(`Failed to add book history for book ${bookId}:`, error);
    return { success: false, error };
  }
};

export const handleCheckBookExistsByHitomiId = async (hitomiId: number) => {
  try {
    if (!hitomiId) {
      return { success: false, error: "Hitomi ID is required." };
    }
    const book = await db("Book")
      .where("hitomi_id", hitomiId.toString())
      .first();
    return { success: true, exists: !!book, bookId: book ? book.id : null };
  } catch (error) {
    console.error(
      `Failed to check book existence for hitomi_id ${hitomiId}:`,
      error,
    );
    return { success: false, error };
  }
};

/**
 * check-books-exist-by-hitomi-ids 응답. 타입을 명시하지 않으면 try/catch가
 * 유니온으로 추론되어 tests/에서 `result.data` 접근이 tsc에 걸린다.
 */
interface CheckBooksExistResult {
  success: boolean;
  /** { [hitomiId]: bookId } — 라이브러리에 없는 ID는 키 자체가 없다 */
  data?: Record<number, number>;
  error?: string;
}

/** whereIn에 한 번에 넣을 최대 개수. SQLite 바인딩 변수 상한을 넉넉히 피한다 */
const HITOMI_ID_CHUNK_SIZE = 500;

/**
 * 여러 갤러리 ID의 보유 여부를 한 번에 확인한다. 카드마다 단건 조회를 부르면
 * 한 페이지(30장)에 30번의 IPC 왕복이 생긴다.
 */
export const handleCheckBooksExistByHitomiIds = async (
  hitomiIds: number[],
): Promise<CheckBooksExistResult> => {
  try {
    if (!Array.isArray(hitomiIds) || hitomiIds.length === 0) {
      return { success: true, data: {} };
    }

    // 중복 ID는 미리 걷어냅니다 (같은 작품이 여러 번 보일 수 있음)
    const uniqueIds = [...new Set(hitomiIds.filter((id) => !!id))];
    const map: Record<number, number> = {};

    for (let i = 0; i < uniqueIds.length; i += HITOMI_ID_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + HITOMI_ID_CHUNK_SIZE);

      // hitomi_id는 마이그레이션에서 문자열 컬럼으로 만들어졌습니다.
      // 숫자로 들어온 ID를 문자열로 바꿔야 매칭됩니다.
      const rows = await db("Book")
        .whereIn(
          "hitomi_id",
          chunk.map((id) => id.toString()),
        )
        .orderBy("id", "asc")
        .select("id", "hitomi_id");

      for (const row of rows) {
        const hitomiId = Number(row.hitomi_id);
        if (Number.isNaN(hitomiId)) continue;
        // 같은 hitomi_id가 여러 권 있으면 가장 오래된 것을 씁니다.
        // 단건 핸들러의 .first()와 결과를 맞추기 위함입니다.
        if (map[hitomiId] === undefined) {
          map[hitomiId] = row.id;
        }
      }
    }

    return { success: true, data: map };
  } catch (error) {
    console.error("Failed to check book existence by hitomi ids:", error);
    return { success: false, error: (error as Error).message };
  }
};

export const handleGetBookHistory = async ({
  pageParam = 0,
  pageSize = 50,
  skipCount = false,
}: {
  pageParam?: number;
  pageSize?: number;
  skipCount?: boolean;
}) => {
  try {
    const historyQuery = db("BookHistory")
      .select(
        "BookHistory.id as history_id",
        "BookHistory.viewed_at",
        "Book.id",
        "Book.title",
        "Book.cover_path",
      )
      .join("Book", "BookHistory.book_id", "Book.id")
      .orderBy("BookHistory.viewed_at", "desc");

    // 메타 조회(1건)에서만 세고 청크 조회에서는 건너뛴다 (라이브러리와 같은 규약)
    const total = skipCount
      ? undefined
      : Number(
          (await db("BookHistory").count("* as count").first())?.count || 0,
        );

    historyQuery.offset(pageParam * pageSize).limit(pageSize);

    const history = await historyQuery;

    return {
      data: history,
      total,
      hasNextPage:
        total === undefined ? undefined : (pageParam + 1) * pageSize < total,
      nextPage: pageParam + 1,
    };
  } catch (error) {
    console.error("[Main] Failed to get book history:", error);
    return {
      success: false,
      error: (error as Error).message || "Unknown error",
    };
  }
};

export const handleDeleteBookHistory = async (historyId: number) => {
  try {
    await db.transaction(async (trx) => {
      const historyEntry = await trx("BookHistory")
        .where("id", historyId)
        .first();
      if (!historyEntry) {
        return; // Or throw an error
      }

      const bookId = historyEntry.book_id;

      // Delete the specific history entry
      await trx("BookHistory").where("id", historyId).del();

      // Find the new latest history entry for the book
      const latestHistory = await trx("BookHistory")
        .where("book_id", bookId)
        .orderBy("viewed_at", "desc")
        .first();

      // Update the book's last_read_at
      await trx("Book")
        .where("id", bookId)
        .update({
          last_read_at: latestHistory ? latestHistory.viewed_at : null,
        });
    });

    return { success: true };
  } catch (error) {
    console.error(`[Main] Failed to delete book history ${historyId}:`, error);
    return {
      success: false,
      error: (error as Error).message || "Unknown error",
    };
  }
};

export const handleClearBookHistory = async () => {
  try {
    await db.transaction(async (trx) => {
      await trx("BookHistory").del();
      await trx("Book").update({ last_read_at: null });
    });
    return { success: true };
  } catch (error) {
    console.error("[Main] Failed to clear book history:", error);
    return {
      success: false,
      error: (error as Error).message || "Unknown error",
    };
  }
};

export const handleDeleteBook = async (
  bookId: number,
  options?: { permanent?: boolean },
) => {
  try {
    const book = await db("Book").where("id", bookId).first();

    if (!book) {
      return { success: false, error: "Book not found." };
    }

    // 실제 파일/폴더 삭제 — 기본은 휴지통 이동, permanent 옵션 시 영구 삭제.
    // 휴지통 이동 실패 시 DB 레코드를 보존해야 하므로 파일 삭제를 먼저 수행한다.
    if (book.path) {
      try {
        const stats = await fs.stat(book.path);
        if (options?.permanent) {
          if (stats.isDirectory()) {
            await fs.rm(book.path, { recursive: true, force: true });
          } else if (stats.isFile()) {
            await fs.unlink(book.path);
          }
        } else {
          await shell.trashItem(book.path);
        }
      } catch (fileError) {
        const code = (fileError as NodeJS.ErrnoException).code;
        // 파일이 이미 없으면(ENOENT) 정상 진행 — DB만 정리
        if (code !== "ENOENT") {
          // 파일 삭제 실패(영구/휴지통 공통): DB 레코드를 보존하고 실패 반환.
          // 파일과 DB가 항상 함께 유지되거나 함께 삭제되도록 일관성을 보장한다.
          const action = options?.permanent ? "영구 삭제" : "휴지통으로 이동";
          console.error(
            `[Main] Failed to delete physical file/folder ${book.path}:`,
            fileError,
          );
          return {
            success: false,
            error: `파일을 ${action}하지 못했습니다.`,
          };
        }
      }

      // 옆 파일은 책이 없으면 쓸모가 없다. 남아도 해는 없어서 실패는 기록만 한다
      const sidecar = sidecarPathFor(book.path);
      if ((await fileMtimeOrNull(sidecar)) !== null) {
        try {
          if (options?.permanent) {
            await fs.unlink(sidecar);
          } else {
            await shell.trashItem(sidecar);
          }
        } catch (sidecarError) {
          console.error(`[Main] Failed to delete ${sidecar}:`, sidecarError);
        }
      }
    }

    await db.transaction(async (trx) => {
      // 연관 테이블 먼저 삭제
      await trx("BookArtist").where("book_id", bookId).del();
      await trx("BookTag").where("book_id", bookId).del();
      await trx("BookSeries").where("book_id", bookId).del();
      await trx("BookGroup").where("book_id", bookId).del();
      await trx("BookCharacter").where("book_id", bookId).del();
      await trx("BookHistory").where("book_id", bookId).del();

      // 마지막으로 책 레코드 삭제
      await trx("Book").where("id", bookId).del();
    });

    // 썸네일은 캐시 파일이므로 즉시 삭제 (플레이스홀더 제외)
    if (
      book.cover_path &&
      !book.cover_path.startsWith("https://via.placeholder.com")
    ) {
      try {
        await fs.unlink(book.cover_path);
      } catch {
        // ENOENT는 무시 (이미 삭제됨)
      }
    }

    return { success: true };
  } catch (error) {
    console.error(`[Main] Failed to delete book ${bookId}:`, error);
    return {
      success: false,
      error: (error as Error).message || "Unknown error",
    };
  }
};

export function registerBookHandlers() {
  ipcMain.handle("get-books", (_event, params) => handleGetBooks(params));
  ipcMain.handle("get-book", (_event, bookId) => handleGetBook(bookId));
  ipcMain.handle("get-tags", (_event) => handleGetTags());
  ipcMain.handle("get-artists", (_event) => handleGetArtists());
  ipcMain.handle("get-series", (_event) => handleGetSeries());
  ipcMain.handle("get-groups", (_event) => handleGetGroups());
  ipcMain.handle("get-characters", (_event) => handleGetCharacters());
  ipcMain.handle("get-types", (_event) => handleGetTypes());
  ipcMain.handle("get-languages", (_event) => handleGetLanguages());
  ipcMain.handle("get-book-page-paths", (_event, bookId) =>
    handleGetBookPagePaths(bookId),
  );
  ipcMain.handle("update-book-current-page", (_event, params) =>
    handleUpdateBookCurrentPage(params),
  );
  ipcMain.handle("get-book-current-page", (_event, bookId) =>
    handleGetBookCurrentPage(bookId),
  );
  ipcMain.handle("get-library-folder-stats", (_event, folderPath) =>
    handleGetLibraryFolderStats(folderPath),
  );
  ipcMain.handle("get-next-book", (_event, params) =>
    handleGetNextBook(params),
  );
  ipcMain.handle("get-prev-book", (_event, params) =>
    handleGetPrevBook(params),
  );
  ipcMain.handle("get-random-book", (_event, filter) =>
    handleGetRandomBook(filter),
  );
  ipcMain.handle("toggle-book-favorite", (_event, params) =>
    handleToggleBookFavorite(params),
  );
  ipcMain.handle("set-book-rating", (_event, params) =>
    handleSetBookRating(params),
  );
  ipcMain.handle("open-book-folder", (_event, bookPath) =>
    handleOpenBookFolder(bookPath),
  );
  ipcMain.handle("add-book-history", (_event, bookId) =>
    handleAddBookHistory(bookId),
  );
  ipcMain.handle("check-book-exists-by-hitomi-id", (_event, hitomiId) =>
    handleCheckBookExistsByHitomiId(hitomiId),
  );
  ipcMain.handle("check-books-exist-by-hitomi-ids", (_event, hitomiIds) =>
    handleCheckBooksExistByHitomiIds(hitomiIds),
  );
  ipcMain.handle("delete-book", (_event, { bookId, permanent }) =>
    handleDeleteBook(bookId, { permanent }),
  );
  ipcMain.handle("get-book-history", (_event, params) =>
    handleGetBookHistory(params),
  );
  ipcMain.handle("delete-book-history", (_event, historyId) =>
    handleDeleteBookHistory(historyId),
  );
  ipcMain.handle("clear-book-history", () => handleClearBookHistory());
}
