import type { Knex } from "knex";
import db from "../../db/index.js";

// `sub.${sortBy}`로 SQL에 들어가므로 목록 밖의 값은 받지 않는다.
export const SORTABLE_COLUMNS = [
  "title",
  "added_at",
  "file_mtime",
  "last_read_at",
  "artists",
  "groups",
  "page_count",
  "hitomi_id",
  "rating",
  "random",
] as const;

export type SortableColumn = (typeof SORTABLE_COLUMNS)[number];

/** 컬럼 값으로 줄 세우는 정렬. 랜덤은 해시식을 쓰므로 여기에 없다 */
export type ColumnSort = Exclude<SortableColumn, "random">;

export const normalizeSortBy = (value: unknown): SortableColumn =>
  SORTABLE_COLUMNS.includes(value as SortableColumn)
    ? (value as SortableColumn)
    : "added_at";

// orderByRaw에 그대로 보간된다. 타입은 유니온이지만 값은 라우트 쿼리에서 온다.
export const normalizeSortOrder = (value: unknown): "asc" | "desc" =>
  value === "asc" ? "asc" : "desc";

const HITOMI_ID_AS_NUMBER = "CAST(sub.hitomi_id AS INTEGER)";

/** 그리드와 뷰어 이동이 함께 쓰는 정렬. 같은 값끼리는 id로 순서를 정한다 */
export function applySortOrder(
  query: Knex.QueryBuilder,
  sortBy: ColumnSort,
  order: "asc" | "desc",
) {
  if (sortBy === "hitomi_id") {
    query.orderByRaw(`${HITOMI_ID_AS_NUMBER} ${order}, sub.id ${order}`);
  } else {
    query.orderBy(`sub.${sortBy}`, order).orderBy("sub.id", order);
  }
}

/**
 * 정렬된 목록에서 현재 책 바로 옆의 책이 맨 앞에 오도록 조건과 정렬을 건다.
 *
 * `toward`는 정렬 값이 커지는 쪽("asc")인지 작아지는 쪽("desc")인지다.
 * SQLite는 NULL을 가장 작은 값으로 정렬하지만 NULL과의 비교는 어느 쪽도
 * 참이 아니라서, 값 있는 책과 NULL 그룹 사이를 건너는 조건을 따로 둔다.
 */
export function applySortCursor(
  query: Knex.QueryBuilder,
  {
    sortBy,
    currentValue,
    currentId,
    toward,
  }: {
    sortBy: ColumnSort;
    currentValue: unknown;
    currentId: number;
    toward: "asc" | "desc";
  },
) {
  const column = `sub.${sortBy}`;
  const isHitomiId = sortBy === "hitomi_id";
  // 문자열로 저장된 hitomi_id는 숫자로 바꿔 비교해야 그리드 순서와 맞는다
  const valueExpr = isHitomiId
    ? db.raw(HITOMI_ID_AS_NUMBER)
    : db.raw("??", [column]);
  const isNull = currentValue === null || currentValue === undefined;
  const value = (
    isHitomiId ? Number(currentValue) : currentValue
  ) as Knex.Value;

  if (toward === "asc") {
    if (isNull) {
      // NULL 그룹은 맨 앞이다. 같은 그룹의 뒤쪽 id, 그다음이 값 있는 모든 책
      query.where((builder) =>
        builder
          .whereNotNull(column)
          .orWhere((b) => b.whereNull(column).where("sub.id", ">", currentId)),
      );
    } else {
      query.where((builder) =>
        builder
          .where(valueExpr, ">", value)
          .orWhere((b) =>
            b.where(valueExpr, "=", value).where("sub.id", ">", currentId),
          ),
      );
    }
  } else if (isNull) {
    // NULL 그룹은 맨 뒤다. 남은 것은 같은 그룹의 더 작은 id뿐
    query.whereNull(column).where("sub.id", "<", currentId);
  } else {
    query.where((builder) =>
      builder
        .where(valueExpr, "<", value)
        .orWhere((b) =>
          b.where(valueExpr, "=", value).where("sub.id", "<", currentId),
        )
        // 이 절이 없으면 값 있는 마지막 책에서 NULL 그룹으로 넘어가지 못한다.
        // 내림차순 정렬이 NULL을 뒤로 밀어, 값 있는 책이 남아 있으면 그쪽이 먼저다
        .orWhereNull(column),
    );
  }

  applySortOrder(query, sortBy, toward);
}
