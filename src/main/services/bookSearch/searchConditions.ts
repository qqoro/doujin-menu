import type { Knex } from "knex";
import {
  isNumericTerm,
  type NumberRange,
  type ParsedSearchTerms,
} from "./searchQuery.js";

/** hitomi_id는 문자열 컬럼이라 정렬과 마찬가지로 숫자로 바꿔 비교한다 */
const HITOMI_ID_EXPR = "CAST(sub.hitomi_id AS INTEGER)";
/** page_count 0은 페이지를 셀 수 없었던 책이라 NULL과 같이 "모름"으로 본다 */
const PAGE_EXPR = "NULLIF(sub.page_count, 0)";

const RANGE_TERMS = [
  { key: "idRanges", expr: HITOMI_ID_EXPR },
  { key: "pageRanges", expr: PAGE_EXPR },
  { key: "ratingRanges", expr: "sub.rating" },
] as const;

const RELATION_TERMS = [
  { key: "artistTerms", link: "BookArtist", table: "Artist", fk: "artist_id" },
  { key: "groupTerms", link: "BookGroup", table: "Group", fk: "group_id" },
  {
    key: "characterTerms",
    link: "BookCharacter",
    table: "Character",
    fk: "character_id",
  },
  { key: "tagTerms", link: "BookTag", table: "Tag", fk: "tag_id" },
  { key: "seriesTerms", link: "BookSeries", table: "Series", fk: "series_id" },
] as const;

const rangeConditions = (expr: string, range: NumberRange) => {
  const conditions: string[] = [];
  const bindings: number[] = [];
  if (range.min !== undefined) {
    conditions.push(`${expr} >= ?`);
    bindings.push(range.min);
  }
  if (range.max !== undefined) {
    conditions.push(`${expr} <= ?`);
    bindings.push(range.max);
  }
  return { sql: conditions.join(" AND "), bindings };
};

/** 값을 모르는(NULL) 책은 비교 결과가 NULL이라 자연히 빠진다 */
const whereInRange = (
  query: Knex.QueryBuilder,
  expr: string,
  range: NumberRange,
) => {
  const { sql, bindings } = rangeConditions(expr, range);
  query.whereRaw(sql, bindings);
};

/** 범위를 빼는 조건이 값을 모르는 책까지 지우면 안 되므로 NULL을 따로 살린다 */
const whereNotInRange = (
  query: Knex.QueryBuilder,
  expr: string,
  range: NumberRange,
) => {
  const { sql, bindings } = rangeConditions(expr, range);
  query.whereRaw(`(NOT (${sql}) OR ${expr} IS NULL)`, bindings);
};

/** 이 책에 해당 이름의 작가·태그 등이 연결돼 있는지 보는 서브쿼리 */
const linkedByName = (
  relation: (typeof RELATION_TERMS)[number],
  name: string,
) =>
  function (this: Knex.QueryBuilder) {
    this.from(relation.link)
      .innerJoin(
        relation.table,
        `${relation.link}.${relation.fk}`,
        `${relation.table}.id`,
      )
      .whereRaw(`${relation.link}.book_id = sub.id`)
      .whereRaw(`LOWER(\`${relation.table}\`.name) = ?`, [name]);
  };

/**
 * 검색어 조건을 `sub` 별칭의 Book 쿼리에 붙인다.
 * 시리즈 검색도 소속 책을 `sub`로 두고 같은 조건을 쓴다.
 */
export function applySearchTerms(
  mainQuery: Knex.QueryBuilder,
  terms: ParsedSearchTerms,
) {
  const { exclude } = terms;

  if (terms.idTerms.length > 0) {
    mainQuery.whereIn("sub.hitomi_id", terms.idTerms);
  }
  for (const { key, expr } of RANGE_TERMS) {
    for (const range of terms[key]) whereInRange(mainQuery, expr, range);
  }
  for (const relation of RELATION_TERMS) {
    for (const name of terms[relation.key]) {
      mainQuery.whereExists(linkedByName(relation, name));
    }
  }
  for (const type of terms.typeTerms) {
    mainQuery.whereRaw("LOWER(sub.type) LIKE ?", [`%${type}%`]);
  }
  for (const language of terms.languageTerms) {
    mainQuery.whereRaw(
      // 괄호가 없으면 OR이 앞뒤 AND 조건을 갈라 다른 검색어가 무시된다
      "(LOWER(sub.language_name_english) LIKE ? OR LOWER(sub.language_name_local) LIKE ?)",
      [`%${language}%`, `%${language}%`],
    );
  }
  for (const titleTerm of terms.titleTerms) {
    // 숫자만 친 낱말은 히토미 ID일 수 있다. 제목 검색을 OR로 남겨둬야
    // "3권"처럼 제목에 숫자가 든 책을 찾던 경우가 죽지 않는다
    if (isNumericTerm(titleTerm)) {
      mainQuery.where(function () {
        this.whereRaw("LOWER(sub.title) LIKE ?", [`%${titleTerm}%`]).orWhere(
          "sub.hitomi_id",
          titleTerm,
        );
      });
    } else {
      mainQuery.whereRaw("LOWER(sub.title) LIKE ?", [`%${titleTerm}%`]);
    }
  }

  if (exclude.idTerms.length > 0) {
    mainQuery.whereNotIn("sub.hitomi_id", exclude.idTerms);
  }
  for (const { key, expr } of RANGE_TERMS) {
    for (const range of exclude[key]) whereNotInRange(mainQuery, expr, range);
  }
  for (const relation of RELATION_TERMS) {
    for (const name of exclude[relation.key]) {
      mainQuery.whereNotExists(linkedByName(relation, name));
    }
  }
  // 값이 없는(NULL) 책은 NOT LIKE가 NULL이 되어 같이 빠지므로 빈 문자열로 본다
  for (const type of exclude.typeTerms) {
    mainQuery.whereRaw("COALESCE(LOWER(sub.type), '') NOT LIKE ?", [
      `%${type}%`,
    ]);
  }
  for (const language of exclude.languageTerms) {
    mainQuery.whereRaw(
      "COALESCE(LOWER(sub.language_name_english), '') NOT LIKE ? AND COALESCE(LOWER(sub.language_name_local), '') NOT LIKE ?",
      [`%${language}%`, `%${language}%`],
    );
  }
  for (const titleTerm of exclude.titleTerms) {
    mainQuery.whereRaw("LOWER(sub.title) NOT LIKE ?", [`%${titleTerm}%`]);
    // 포함과 짝을 맞춘다. 숫자로 찾아지는 책은 숫자로 제외도 되어야 한다
    if (isNumericTerm(titleTerm)) {
      mainQuery.whereRaw("(sub.hitomi_id IS NULL OR sub.hitomi_id != ?)", [
        titleTerm,
      ]);
    }
  }
}
