import { ipcMain } from "electron";
import type { Knex } from "knex";
import db from "../db/index.js";
import type {
  SeriesCollection,
  SeriesCollectionWithBooks,
} from "../db/types.js";
import { console } from "../main.js";
import { nextSeriesOrderIndex } from "../services/seriesAssignment/assignment.js";
import {
  runSeriesJob,
  type SeriesSettings,
} from "../services/seriesAssignment/runner.js";
import { applySearchTerms } from "../services/bookSearch/searchConditions.js";
import {
  emptySearchTerms,
  parseSearchQuery,
  type ExcludeTerms,
  type ParsedSearchTerms,
} from "../services/bookSearch/searchQuery.js";
import { mapBooksToResponse } from "./bookHandler.js";

/** 책 조건을 하나씩 떼어 낸다. 조건마다 맞는 책이 서로 달라도 되게 하려는 것이다 */
const splitBookTerms = (terms: ExcludeTerms): ParsedSearchTerms[] =>
  (Object.keys(terms) as (keyof ExcludeTerms)[])
    .filter((key) => key !== "titleTerms")
    .flatMap((key) =>
      (terms[key] as unknown[]).map((value) => ({
        ...emptySearchTerms(),
        [key]: [value],
        exclude: emptySearchTerms(),
      })),
    );

/** 이 시리즈의 소속 책 중 조건에 맞는 책 */
const seriesBooksMatching = (terms: ParsedSearchTerms) =>
  function (this: Knex.QueryBuilder) {
    this.from("Book as sub").whereRaw(
      "sub.series_collection_id = SeriesCollection.id",
    );
    applySearchTerms(this, terms);
  };

/**
 * 검색어 해석은 라이브러리와 같은 `parseSearchQuery`를 쓴다.
 * - 접두어 없는 낱말: 시리즈 이름
 * - 접두어 조건: 조건마다 소속 책 중 한 권이라도 맞으면 포함
 * - 제외 조건: 그 조건에 맞는 소속 책이 한 권이라도 있으면 뺀다
 */
function applySeriesSearch(query: Knex.QueryBuilder, searchQuery: string) {
  const { titleTerms, exclude, ...bookTerms } = parseSearchQuery(searchQuery);

  for (const term of titleTerms) {
    query.where("SeriesCollection.name", "like", `%${term}%`);
  }
  for (const term of exclude.titleTerms) {
    query.whereNot("SeriesCollection.name", "like", `%${term}%`);
  }
  for (const terms of splitBookTerms({ ...bookTerms, titleTerms: [] })) {
    query.whereExists(seriesBooksMatching(terms));
  }
  for (const terms of splitBookTerms(exclude)) {
    query.whereNotExists(seriesBooksMatching(terms));
  }
}

/**
 * 모든 시리즈 컬렉션 조회 (페이지네이션, 검색 지원)
 *
 * 검색 문법은 `applySeriesSearch` 참고. 여러 검색어는 AND 결합
 *
 * 페이지네이션:
 * - 기존 page/limit (page는 1-based) 또는 pageParam/pageSize (pageParam은 0-based) 지원
 * - 둘 다 제공되면 pageParam/pageSize가 우선
 */
export async function handleGetSeriesCollections(params: {
  page?: number;
  limit?: number;
  /** 무한 스크롤용 페이지 (0-based). 제공 시 page 대신 사용 */
  pageParam?: number;
  /** 무한 스크롤용 페이지 크기. 제공 시 limit 대신 사용 */
  pageSize?: number;
  filterType?: "all" | "auto" | "manual";
  sortBy?: "name" | "book_count" | "match_grade" | "created_at";
  sortOrder?: "asc" | "desc";
  /** 검색어 (라이브러리 검색과 같은 접두어 지원) */
  searchQuery?: string;
}) {
  try {
    const {
      page = 1,
      limit = 50,
      pageParam,
      pageSize,
      filterType = "all",
      sortBy = "name",
      sortOrder = "asc",
      searchQuery = "",
    } = params;

    // 무한 스크롤(pageParam/pageSize) 우선, 없으면 기존 page/limit 사용
    const effectivePage = pageParam !== undefined ? pageParam : page; // pageParam은 0-based, page는 1-based → offset 계산에서 보정
    const effectiveLimit = pageSize !== undefined ? pageSize : limit;
    const isPageParam = pageParam !== undefined;
    const offset = isPageParam
      ? effectivePage * effectiveLimit
      : (effectivePage - 1) * effectiveLimit;

    const query = db("SeriesCollection");

    if (searchQuery) {
      applySeriesSearch(query, searchQuery);
    }

    if (filterType === "auto") {
      query.where("SeriesCollection.is_auto_generated", true);
    } else if (filterType === "manual") {
      query.where("SeriesCollection.is_manually_edited", true);
    }

    // 정렬·자르기를 붙이기 전에 센다
    const countResult = await query.clone().count("* as count").first();
    const totalCount = Number(countResult?.count ?? 0);

    query.select("SeriesCollection.*");

    // 정렬 (book_count 정렬은 서브쿼리 사용, 나머지는 직접 정렬)
    if (sortBy === "book_count") {
      query.orderByRaw(
        `(SELECT COUNT(*) FROM Book WHERE Book.series_collection_id = SeriesCollection.id) ${sortOrder}`,
      );
    } else if (sortBy === "match_grade") {
      query.orderByRaw(
        `CASE
          WHEN SeriesCollection.is_manually_edited THEN 4
          WHEN SeriesCollection.match_grade = 'certain' THEN 3
          WHEN SeriesCollection.match_grade = 'likely' THEN 2
          WHEN SeriesCollection.match_grade = 'loose' THEN 1
          ELSE 0
        END ${sortOrder === "desc" ? "desc" : "asc"}`,
      );
    } else {
      query.orderBy(`SeriesCollection.${sortBy}`, sortOrder);
    }

    // 페이지네이션 적용
    const collections = await query.limit(effectiveLimit).offset(offset);

    // 각 시리즈의 책 수 및 첫 번째 책 표지 조회
    const collectionsWithCount = await Promise.all(
      collections.map(async (collection: SeriesCollection) => {
        const bookCount = await db("Book")
          .where("series_collection_id", collection.id)
          .count("* as count")
          .first();

        // 첫 번째 책의 표지 이미지 가져오기 (series_order_index 순)
        const firstBook = await db("Book")
          .where("series_collection_id", collection.id)
          .orderBy("series_order_index", "asc")
          .select("cover_path")
          .first();

        return {
          ...collection,
          book_count: (bookCount as { count: number } | undefined)?.count || 0,
          cover_image: collection.cover_image || firstBook?.cover_path || null,
        };
      }),
    );

    // 무한 스크롤 지원을 위한 다음 페이지 정보 계산
    const fetchedCount = collections.length;
    const hasNextPage = offset + fetchedCount < totalCount;
    const nextPage = hasNextPage
      ? isPageParam
        ? effectivePage + 1
        : effectivePage + 1
      : undefined;

    return {
      success: true,
      data: {
        collections: collectionsWithCount,
        pagination: {
          page: isPageParam ? effectivePage + 1 : effectivePage,
          limit: effectiveLimit,
          totalCount,
          totalPages: Math.ceil(totalCount / effectiveLimit),
        },
        hasNextPage,
        nextPage,
      },
    };
  } catch (error) {
    console.error("시리즈 컬렉션 조회 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 특정 시리즈 컬렉션 상세 조회 (소속 책 포함)
 */
export async function handleGetSeriesCollectionById(seriesId: number) {
  try {
    const collection = await db("SeriesCollection")
      .where("id", seriesId)
      .first();

    if (!collection) {
      return {
        success: false,
        error: "시리즈를 찾을 수 없습니다",
      };
    }

    // 소속 책들 조회 (순서대로)
    const rows = await db("Book")
      .where("series_collection_id", seriesId)
      .orderBy("series_order_index", "asc");
    const books = await mapBooksToResponse(rows);

    const result: SeriesCollectionWithBooks = {
      ...collection,
      books,
      book_count: books.length,
    };

    return {
      success: true,
      data: result,
    };
  } catch (error) {
    console.error("시리즈 상세 조회 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈 컬렉션 생성 (수동)
 */
export async function handleCreateSeriesCollection(data: {
  name: string;
  description?: string;
  cover_image?: string;
}) {
  try {
    const [id] = await db("SeriesCollection").insert({
      name: data.name,
      description: data.description || null,
      cover_image: data.cover_image || null,
      is_auto_generated: false,
      is_manually_edited: true,
      created_at: db.fn.now(),
      updated_at: db.fn.now(),
    });

    const created = await db("SeriesCollection").where("id", id).first();

    return {
      success: true,
      data: created,
    };
  } catch (error) {
    console.error("시리즈 생성 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈 컬렉션 수정
 */
export async function handleUpdateSeriesCollection(
  seriesId: number,
  data: Partial<SeriesCollection>,
) {
  try {
    await db("SeriesCollection")
      .where("id", seriesId)
      .update({
        ...data,
        is_manually_edited: true, // 수동 수정 플래그 설정
        updated_at: db.fn.now(),
      });

    const updated = await db("SeriesCollection").where("id", seriesId).first();

    return {
      success: true,
      data: updated,
    };
  } catch (error) {
    console.error("시리즈 수정 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈 컬렉션 삭제
 */
export async function handleDeleteSeriesCollection(seriesId: number) {
  try {
    await db.transaction(async (trx) => {
      // 소속 책들의 series_collection_id를 NULL로 설정
      await trx("Book").where("series_collection_id", seriesId).update({
        series_collection_id: null,
        series_order_index: null,
      });

      // 시리즈 삭제
      await trx("SeriesCollection").where("id", seriesId).delete();
    });

    return {
      success: true,
    };
  } catch (error) {
    console.error("시리즈 삭제 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/** 자동 시리즈를 모두 다시 묶는다 */
export async function handleRunSeriesDetection(
  settings?: Partial<SeriesSettings>,
) {
  try {
    const data = await runSeriesJob({ type: "rebuild" }, settings);
    console.log(
      `[SeriesCollection] 시리즈 감지 완료: ${data.created}개 생성, ${data.updated}개 변경, ${data.removed}개 삭제`,
    );
    return { success: true, data };
  } catch (error) {
    console.error("자동 감지 실행 실패:", error);
    return { success: false, error: (error as Error).message };
  }
}

/**
 * 시리즈에 책 추가
 */
export async function handleAddBookToSeries(
  bookId: number,
  seriesId: number,
  orderIndex?: number,
) {
  try {
    // 순서 인덱스가 없으면 자동 할당
    let finalOrderIndex = orderIndex;

    if (finalOrderIndex === undefined) {
      finalOrderIndex = await nextSeriesOrderIndex(db, seriesId);
    }

    await db("Book").where("id", bookId).update({
      series_collection_id: seriesId,
      series_order_index: finalOrderIndex,
    });

    // 시리즈를 수동 편집으로 표시
    await db("SeriesCollection").where("id", seriesId).update({
      is_manually_edited: true,
      updated_at: db.fn.now(),
    });

    return {
      success: true,
    };
  } catch (error) {
    console.error("시리즈에 책 추가 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈에서 책 제거
 */
export async function handleRemoveBookFromSeries(bookId: number) {
  try {
    const book = await db("Book").where("id", bookId).first();

    if (!book || !book.series_collection_id) {
      return {
        success: false,
        error: "책이 시리즈에 속해있지 않습니다",
      };
    }

    const seriesId = book.series_collection_id;

    await db("Book").where("id", bookId).update({
      series_collection_id: null,
      series_order_index: null,
    });

    // 시리즈를 수동 편집으로 표시
    await db("SeriesCollection").where("id", seriesId).update({
      is_manually_edited: true,
      updated_at: db.fn.now(),
    });

    return {
      success: true,
    };
  } catch (error) {
    console.error("시리즈에서 책 제거 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈 내 책 순서 변경
 */
export async function handleReorderBooksInSeries(
  seriesId: number,
  bookIds: number[],
) {
  try {
    await db.transaction(async (trx) => {
      for (let i = 0; i < bookIds.length; i++) {
        await trx("Book")
          .where("id", bookIds[i])
          .update({
            series_order_index: i + 1,
          });
      }

      // 시리즈를 수동 편집으로 표시
      await trx("SeriesCollection").where("id", seriesId).update({
        is_manually_edited: true,
        updated_at: db.fn.now(),
      });
    });

    return {
      success: true,
    };
  } catch (error) {
    console.error("책 순서 변경 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈 병합
 */
export async function handleMergeSeriesCollections(
  sourceId: number,
  targetId: number,
) {
  try {
    await db.transaction(async (trx) => {
      // source 시리즈의 책들을 target 시리즈로 이동
      const sourceBooks = await trx("Book")
        .where("series_collection_id", sourceId)
        .select("*");

      // target 시리즈의 현재 최대 순서
      const maxOrder = await trx("Book")
        .where("series_collection_id", targetId)
        .max("series_order_index as max")
        .first();

      let nextOrder = ((maxOrder as { max: number } | undefined)?.max || 0) + 1;

      for (const book of sourceBooks) {
        await trx("Book").where("id", book.id).update({
          series_collection_id: targetId,
          series_order_index: nextOrder++,
        });
      }

      // source 시리즈 삭제
      await trx("SeriesCollection").where("id", sourceId).delete();

      // target 시리즈를 수동 편집으로 표시
      await trx("SeriesCollection").where("id", targetId).update({
        is_manually_edited: true,
        updated_at: db.fn.now(),
      });
    });

    return {
      success: true,
    };
  } catch (error) {
    console.error("시리즈 병합 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈 분할
 */
export async function handleSplitSeriesCollection(
  sourceSeriesId: number,
  bookIds: number[],
  newSeriesName: string,
) {
  try {
    let newSeriesId: number;

    await db.transaction(async (trx) => {
      // 새 시리즈 생성
      [newSeriesId] = await trx("SeriesCollection").insert({
        name: newSeriesName,
        is_auto_generated: false,
        is_manually_edited: true,
        created_at: db.fn.now(),
        updated_at: db.fn.now(),
      });

      // 선택된 책들을 새 시리즈로 이동
      for (let i = 0; i < bookIds.length; i++) {
        await trx("Book")
          .where("id", bookIds[i])
          .update({
            series_collection_id: newSeriesId,
            series_order_index: i + 1,
          });
      }

      // 원본 시리즈를 수동 편집으로 표시
      await trx("SeriesCollection").where("id", sourceSeriesId).update({
        is_manually_edited: true,
        updated_at: db.fn.now(),
      });
    });

    const newSeries = await db("SeriesCollection")
      .where("id", newSeriesId!)
      .first();

    return {
      success: true,
      data: newSeries,
    };
  } catch (error) {
    console.error("시리즈 분할 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈의 다음 권 조회
 */
export async function handleGetNextBookInSeries(currentBookId: number) {
  try {
    const currentBook = await db("Book").where("id", currentBookId).first();

    if (!currentBook || !currentBook.series_collection_id) {
      return {
        success: false,
        error: "책이 시리즈에 속해있지 않습니다",
      };
    }

    const nextBook = await db("Book")
      .where("series_collection_id", currentBook.series_collection_id)
      .where("series_order_index", ">", currentBook.series_order_index || 0)
      .orderBy("series_order_index", "asc")
      .first();

    return {
      success: true,
      data: nextBook || null,
    };
  } catch (error) {
    console.error("다음 권 조회 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈의 이전 권 조회
 */
export async function handleGetPreviousBookInSeries(currentBookId: number) {
  try {
    const currentBook = await db("Book").where("id", currentBookId).first();

    if (!currentBook || !currentBook.series_collection_id) {
      return {
        success: false,
        error: "책이 시리즈에 속해있지 않습니다",
      };
    }

    const prevBook = await db("Book")
      .where("series_collection_id", currentBook.series_collection_id)
      .where("series_order_index", "<", currentBook.series_order_index || 0)
      .orderBy("series_order_index", "desc")
      .first();

    return {
      success: true,
      data: prevBook || null,
    };
  } catch (error) {
    console.error("이전 권 조회 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * 시리즈의 전체 책 목록 조회
 */
export async function handleGetSeriesBooks(seriesId: number) {
  try {
    const books = await db("Book")
      .where("series_collection_id", seriesId)
      .orderBy("series_order_index", "asc")
      .select("*");

    return {
      success: true,
      data: books,
    };
  } catch (error) {
    console.error("시리즈 책 목록 조회 실패:", error);
    return {
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * IPC 핸들러 등록
 */
export function registerSeriesCollectionHandlers() {
  ipcMain.handle("get-series-collections", (_event, params) =>
    handleGetSeriesCollections(params),
  );
  ipcMain.handle("get-series-collection-by-id", (_event, seriesId) =>
    handleGetSeriesCollectionById(seriesId),
  );
  ipcMain.handle("create-series-collection", (_event, data) =>
    handleCreateSeriesCollection(data),
  );
  ipcMain.handle("update-series-collection", (_event, { seriesId, data }) =>
    handleUpdateSeriesCollection(seriesId, data),
  );
  ipcMain.handle("delete-series-collection", (_event, seriesId) =>
    handleDeleteSeriesCollection(seriesId),
  );
  ipcMain.handle("run-series-detection", (_event, options) =>
    handleRunSeriesDetection(options),
  );
  ipcMain.handle(
    "add-book-to-series",
    (_event, { bookId, seriesId, orderIndex }) =>
      handleAddBookToSeries(bookId, seriesId, orderIndex),
  );
  ipcMain.handle("remove-book-from-series", (_event, bookId) =>
    handleRemoveBookFromSeries(bookId),
  );
  ipcMain.handle("reorder-books-in-series", (_event, { seriesId, bookIds }) =>
    handleReorderBooksInSeries(seriesId, bookIds),
  );
  ipcMain.handle("merge-series-collections", (_event, { sourceId, targetId }) =>
    handleMergeSeriesCollections(sourceId, targetId),
  );
  ipcMain.handle(
    "split-series-collection",
    (_event, { sourceSeriesId, bookIds, newSeriesName }) =>
      handleSplitSeriesCollection(sourceSeriesId, bookIds, newSeriesName),
  );
  ipcMain.handle("get-next-book-in-series", (_event, currentBookId) =>
    handleGetNextBookInSeries(currentBookId),
  );
  ipcMain.handle("get-previous-book-in-series", (_event, currentBookId) =>
    handleGetPreviousBookInSeries(currentBookId),
  );
  ipcMain.handle("get-series-books", (_event, seriesId) =>
    handleGetSeriesBooks(seriesId),
  );
}
