import { ipcMain, shell } from "electron";
import fs from "fs/promises";
import type { Knex } from "knex";
import path from "path";
import * as yauzl from "yauzl";
import type { Book, FilterParams, ReadStatus } from "../../types/ipc.js";
import db from "../db/index.js";
import { console } from "../main.js";
import {
  fileMtimeOrNull,
  sidecarPathFor,
} from "../services/bookInfo/infoFile.js";
import { broadcast } from "../utils/broadcast.js";
import { naturalSort } from "../utils/index.js";
import { whereUnderPath } from "../utils/libraryPath.js";
import { store as configStore } from "./configHandler.js";

/** `id:>3000000` `page:>100` 같은 숫자 범위 조건. 양끝은 포함이다 */
export interface NumberRange {
  min?: number;
  max?: number;
}

export interface ExcludeTerms {
  titleTerms: string[];
  idTerms: string[];
  idRanges: NumberRange[];
  pageRanges: NumberRange[];
  ratingRanges: NumberRange[];
  artistTerms: string[];
  tagTerms: string[];
  seriesTerms: string[];
  groupTerms: string[];
  typeTerms: string[];
  languageTerms: string[];
  characterTerms: string[];
}

export interface ParsedSearchTerms extends ExcludeTerms {
  exclude: ExcludeTerms;
}

const SEARCH_PREFIXES =
  "id|page|rating|artist|group|type|language|series|character|tag";

const PREFIXED_TERM_REGEX = new RegExp(
  `(-?)(${SEARCH_PREFIXES}):(.+?)(?=\\s+(?!(?:-?(?:${SEARCH_PREFIXES})):)|\\s*-?(?:${SEARCH_PREFIXES}):|$)`,
  "g",
);

/**
 * 숫자만으로 이루어진 낱말인지. `id:`를 붙이지 않아도 히토미 ID로 찾아주려고
 * 쓴다. "1234567화"처럼 숫자에 글자가 붙은 건 제목으로 본다.
 */
const isNumericTerm = (term: string): boolean => /^\d+$/.test(term);

/** `>3000000` `<=3200000` `3000000-3200000` `3000000~3200000` */
const RANGE_REGEX = /^(?:(>=?|<=?)(\d+)|(\d+)\s*[-~]\s*(\d+))$/;

/**
 * 범위 표현이면 범위로, 아니면 null. 시작이 끝보다 크게 적힌 경우는 뒤집어 받는다.
 * `id:`는 null이면 문자열 그대로 정확히 일치시킨다.
 */
const parseNumberRange = (value: string): NumberRange | null => {
  const match = RANGE_REGEX.exec(value.replace(/\s+/g, ""));
  if (!match) return null;

  const [, operator, operand, from, to] = match;

  // 정수 컬럼이라 초과·미만은 경계를 한 칸 밀어 포함 범위로 바꿔 둔다
  if (operator) {
    const bound = Number(operand);
    if (operator === ">") return { min: bound + 1 };
    if (operator === ">=") return { min: bound };
    if (operator === "<") return { max: bound - 1 };
    return { max: bound };
  }

  const start = Number(from);
  const end = Number(to);
  return start <= end ? { min: start, max: end } : { min: end, max: start };
};

/** `page:` `rating:` 뒤의 값. 숫자 하나는 그 값과 같은 것만, 숫자가 아니면 null */
const parseNumberCondition = (value: string): NumberRange | null => {
  const range = parseNumberRange(value);
  if (range) return range;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const exact = Number(trimmed);
  return { min: exact, max: exact };
};

// 검색어 문자열을 프리픽스별로 분류하여 반환
export function parseSearchQuery(searchQuery: string): ParsedSearchTerms {
  const result: ParsedSearchTerms = {
    titleTerms: [],
    idTerms: [],
    idRanges: [],
    pageRanges: [],
    ratingRanges: [],
    artistTerms: [],
    tagTerms: [],
    seriesTerms: [],
    groupTerms: [],
    typeTerms: [],
    languageTerms: [],
    characterTerms: [],
    exclude: {
      titleTerms: [],
      idTerms: [],
      idRanges: [],
      pageRanges: [],
      ratingRanges: [],
      artistTerms: [],
      tagTerms: [],
      seriesTerms: [],
      groupTerms: [],
      typeTerms: [],
      languageTerms: [],
      characterTerms: [],
    },
  };

  if (!searchQuery) return result;

  const lowerCaseQuery = searchQuery.toLowerCase();
  const rawTitleTerms: string[] = [];

  let lastIndex = 0;
  let match;

  while ((match = PREFIXED_TERM_REGEX.exec(lowerCaseQuery)) !== null) {
    const isNegated = match[1] === "-";
    const prefix = match[2];
    const value = match[3].trim();

    const leadingText = lowerCaseQuery.substring(lastIndex, match.index).trim();
    if (leadingText) {
      rawTitleTerms.push(...leadingText.split(" ").filter((t) => t.length > 0));
    }

    const target = isNegated ? result.exclude : result;
    switch (prefix) {
      case "id": {
        const range = parseNumberRange(value);
        if (range) {
          target.idRanges.push(range);
        } else {
          target.idTerms.push(value);
        }
        break;
      }
      case "page": {
        const range = parseNumberCondition(value);
        if (range) target.pageRanges.push(range);
        break;
      }
      case "rating": {
        const range = parseNumberCondition(value);
        if (range) target.ratingRanges.push(range);
        break;
      }
      case "artist":
        target.artistTerms.push(value);
        break;
      case "group":
        target.groupTerms.push(value);
        break;
      case "type":
        target.typeTerms.push(value);
        break;
      case "language":
        target.languageTerms.push(value);
        break;
      case "series":
        target.seriesTerms.push(value);
        break;
      case "character":
        target.characterTerms.push(value);
        break;
      case "tag":
        target.tagTerms.push(value);
        break;
    }
    lastIndex = PREFIXED_TERM_REGEX.lastIndex;
  }

  const remainingText = lowerCaseQuery.substring(lastIndex).trim();
  if (remainingText) {
    rawTitleTerms.push(...remainingText.split(" ").filter((t) => t.length > 0));
  }

  // male:/female: 접두사가 있는 항목은 tagTerms로 이동, - 접두사는 제외 조건으로 분류
  for (const term of rawTitleTerms) {
    if (term.startsWith("-")) {
      const stripped = term.slice(1);
      if (stripped.startsWith("male:") || stripped.startsWith("female:")) {
        result.exclude.tagTerms.push(stripped);
      } else if (stripped) {
        result.exclude.titleTerms.push(stripped);
      }
    } else if (term.startsWith("male:") || term.startsWith("female:")) {
      result.tagTerms.push(term);
    } else {
      result.titleTerms.push(term);
    }
  }

  return result;
}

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
 * 완독 판정. 읽는 중·안 읽음은 이 조건의 부정 위에 세워지므로, 세 구간은
 * 정의상 서로 겹치지 않고 전체를 덮는다.
 *
 * COALESCE로 NULL을 먼저 0으로 눌러두는 것이 핵심이다. NULL이 남으면 `NOT`의
 * 결과가 참도 거짓도 아닌 NULL이 되어, page_count를 모르는 책이 세 구간
 * 어디에도 잡히지 않고 사라진다. page_count가 0이거나 NULL이면 끝을 알 수 없어
 * 완독이 될 수 없고, 그런 책은 읽은 만큼에 따라 안 읽음이나 읽는 중으로 간다.
 */
const COMPLETED_CONDITION =
  "(COALESCE(sub.page_count, 0) > 0 AND COALESCE(sub.current_page, 0) >= sub.page_count)";

/**
 * 읽음 상태 구간별 조건.
 *
 * `last_read_at`이 아니라 `current_page`로 가른다. 책을 열기만 해도
 * `last_read_at`은 채워지므로, 그 기준으로는 1페이지에서 멈춘 책까지 읽은 책이
 * 되어버린다. 세 구간은 통계 화면의 분류와 같은 기준이며 겹치지도 빠지지도 않는다.
 */
const READ_STATUS_CONDITIONS: Record<ReadStatus, string> = {
  completed: COMPLETED_CONDITION,
  reading: `(COALESCE(sub.current_page, 0) > 1 AND NOT ${COMPLETED_CONDITION})`,
  unread: `(COALESCE(sub.current_page, 0) <= 1 AND NOT ${COMPLETED_CONDITION})`,
};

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

/** hitomi_id는 문자열 컬럼이라 정렬과 마찬가지로 숫자로 바꿔 비교한다 */
const HITOMI_ID_EXPR = "CAST(sub.hitomi_id AS INTEGER)";
/** page_count 0은 페이지를 셀 수 없었던 책이라 NULL과 같이 "모름"으로 본다 */
const PAGE_EXPR = "NULLIF(sub.page_count, 0)";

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

/**
 * 검색어 조건을 `sub` 별칭의 Book 쿼리에 붙인다.
 * 시리즈 검색도 소속 책을 `sub`로 두고 같은 조건을 쓴다.
 */
export function applySearchTerms(
  mainQuery: Knex.QueryBuilder,
  {
    titleTerms,
    idTerms,
    idRanges,
    pageRanges,
    ratingRanges,
    artistTerms,
    tagTerms,
    seriesTerms,
    groupTerms,
    typeTerms,
    languageTerms,
    characterTerms,
    exclude,
  }: ParsedSearchTerms,
) {
  if (idTerms.length > 0) {
    mainQuery.whereIn("sub.hitomi_id", idTerms);
  }
  for (const range of idRanges) whereInRange(mainQuery, HITOMI_ID_EXPR, range);
  for (const range of pageRanges) whereInRange(mainQuery, PAGE_EXPR, range);
  for (const range of ratingRanges) {
    whereInRange(mainQuery, "sub.rating", range);
  }
  if (artistTerms.length > 0) {
    for (const artist of artistTerms) {
      mainQuery.whereExists(function () {
        this.from("BookArtist")
          .innerJoin("Artist", "BookArtist.artist_id", "Artist.id")
          .whereRaw("BookArtist.book_id = sub.id")
          .whereRaw("LOWER(Artist.name) = ?", [artist]);
      });
    }
  }
  if (groupTerms.length > 0) {
    for (const group of groupTerms) {
      mainQuery.whereExists(function () {
        this.from("BookGroup")
          .innerJoin("Group", "BookGroup.group_id", "Group.id")
          .whereRaw("BookGroup.book_id = sub.id")
          .whereRaw("LOWER(`Group`.name) = ?", [group]);
      });
    }
  }
  if (typeTerms.length > 0) {
    for (const type of typeTerms) {
      mainQuery.whereRaw("LOWER(sub.type) LIKE ?", [`%${type}%`]);
    }
  }
  if (languageTerms.length > 0) {
    for (const language of languageTerms) {
      mainQuery.whereRaw(
        "LOWER(sub.language_name_english) LIKE ? OR LOWER(sub.language_name_local) LIKE ?",
        [`%${language}%`, `%${language}%`],
      );
    }
  }
  if (characterTerms.length > 0) {
    for (const character of characterTerms) {
      mainQuery.whereExists(function () {
        this.from("BookCharacter")
          .innerJoin("Character", "BookCharacter.character_id", "Character.id")
          .whereRaw("BookCharacter.book_id = sub.id")
          .whereRaw("LOWER(`Character`.name) = ?", [character]);
      });
    }
  }
  if (tagTerms.length > 0) {
    for (const tag of tagTerms) {
      mainQuery.whereExists(function () {
        this.from("BookTag")
          .innerJoin("Tag", "BookTag.tag_id", "Tag.id")
          .whereRaw("BookTag.book_id = sub.id")
          .whereRaw("LOWER(Tag.name) = ?", [tag]);
      });
    }
  }
  if (seriesTerms.length > 0) {
    for (const seriesName of seriesTerms) {
      mainQuery.whereExists(function () {
        this.from("BookSeries")
          .innerJoin("Series", "BookSeries.series_id", "Series.id")
          .whereRaw("BookSeries.book_id = sub.id")
          .whereRaw("LOWER(Series.name) = ?", [seriesName]);
      });
    }
  }
  if (titleTerms.length > 0) {
    for (const titleTerm of titleTerms) {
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
  }

  // 제외 조건 적용
  if (exclude.idTerms.length > 0) {
    mainQuery.whereNotIn("sub.hitomi_id", exclude.idTerms);
  }
  for (const range of exclude.idRanges) {
    whereNotInRange(mainQuery, HITOMI_ID_EXPR, range);
  }
  for (const range of exclude.pageRanges) {
    whereNotInRange(mainQuery, PAGE_EXPR, range);
  }
  for (const range of exclude.ratingRanges) {
    whereNotInRange(mainQuery, "sub.rating", range);
  }
  if (exclude.artistTerms.length > 0) {
    for (const artist of exclude.artistTerms) {
      mainQuery.whereNotExists(function () {
        this.from("BookArtist")
          .innerJoin("Artist", "BookArtist.artist_id", "Artist.id")
          .whereRaw("BookArtist.book_id = sub.id")
          .whereRaw("LOWER(Artist.name) = ?", [artist]);
      });
    }
  }
  if (exclude.groupTerms.length > 0) {
    for (const group of exclude.groupTerms) {
      mainQuery.whereNotExists(function () {
        this.from("BookGroup")
          .innerJoin("Group", "BookGroup.group_id", "Group.id")
          .whereRaw("BookGroup.book_id = sub.id")
          .whereRaw("LOWER(`Group`.name) = ?", [group]);
      });
    }
  }
  if (exclude.typeTerms.length > 0) {
    for (const type of exclude.typeTerms) {
      mainQuery.whereRaw("LOWER(sub.type) NOT LIKE ?", [`%${type}%`]);
    }
  }
  if (exclude.languageTerms.length > 0) {
    for (const language of exclude.languageTerms) {
      mainQuery.whereRaw(
        "LOWER(sub.language_name_english) NOT LIKE ? AND LOWER(sub.language_name_local) NOT LIKE ?",
        [`%${language}%`, `%${language}%`],
      );
    }
  }
  if (exclude.characterTerms.length > 0) {
    for (const character of exclude.characterTerms) {
      mainQuery.whereNotExists(function () {
        this.from("BookCharacter")
          .innerJoin("Character", "BookCharacter.character_id", "Character.id")
          .whereRaw("BookCharacter.book_id = sub.id")
          .whereRaw("LOWER(`Character`.name) = ?", [character]);
      });
    }
  }
  if (exclude.tagTerms.length > 0) {
    for (const tag of exclude.tagTerms) {
      mainQuery.whereNotExists(function () {
        this.from("BookTag")
          .innerJoin("Tag", "BookTag.tag_id", "Tag.id")
          .whereRaw("BookTag.book_id = sub.id")
          .whereRaw("LOWER(Tag.name) = ?", [tag]);
      });
    }
  }
  if (exclude.seriesTerms.length > 0) {
    for (const seriesName of exclude.seriesTerms) {
      mainQuery.whereNotExists(function () {
        this.from("BookSeries")
          .innerJoin("Series", "BookSeries.series_id", "Series.id")
          .whereRaw("BookSeries.book_id = sub.id")
          .whereRaw("LOWER(Series.name) = ?", [seriesName]);
      });
    }
  }
  if (exclude.titleTerms.length > 0) {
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

export const normalizeSortBy = (value: unknown): SortableColumn =>
  SORTABLE_COLUMNS.includes(value as SortableColumn)
    ? (value as SortableColumn)
    : "added_at";

// orderByRaw에 그대로 보간된다. 타입은 유니온이지만 값은 라우트 쿼리에서 온다.
export const normalizeSortOrder = (value: unknown): "asc" | "desc" =>
  value === "asc" ? "asc" : "desc";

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
  } else if (sortBy === "hitomi_id") {
    mainQuery.orderByRaw(
      `CAST(sub.hitomi_id AS INTEGER) ${sortOrder}, sub.id ${sortOrder}`,
    );
  } else {
    mainQuery.orderBy(`sub.${sortBy}`, sortOrder).orderBy("sub.id", sortOrder);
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
    const pagePaths: string[] = [];

    // 폴더인 경우
    const isDirectory = await fs
      .stat(bookPath)
      .then((stat) => stat.isDirectory())
      .catch(() => false);
    if (isDirectory) {
      const files = await fs.readdir(bookPath);
      const imageFiles = files
        .filter((file) => file.match(/\.(jpg|jpeg|png|webp|gif|bmp)$/i))
        .sort(naturalSort);
      for (let i = 0; i < imageFiles.length; i++) {
        pagePaths.push(`doujin-menu://${bookId}/${i}`);
      }
      return {
        success: true,
        data: pagePaths,
        title: book.title,
        is_favorite: book.is_favorite,
      };
    } else if (/.(cbz|zip)$/i.exec(bookPath)) {
      // ZIP 파일 처리
      return new Promise((resolve, reject) => {
        yauzl.open(
          bookPath,
          { lazyEntries: true, autoClose: false },
          (err, zipfile) => {
            if (err) {
              console.error(`[Main] Error opening zip file ${bookPath}:`, err);
              return reject({
                success: false,
                error: "Failed to open zip file",
              });
            }

            const imageEntries: { fileName: string; entry: yauzl.Entry }[] = [];
            zipfile.on("entry", (entry) => {
              // 폴더 엔트리 무시
              if (entry.fileName.endsWith("/")) {
                zipfile.readEntry();
                return;
              }

              const ext = path.extname(entry.fileName).toLowerCase();
              if (
                [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"].includes(ext)
              ) {
                imageEntries.push({ fileName: entry.fileName, entry });
              }
              zipfile.readEntry();
            });

            zipfile.on("end", () => {
              imageEntries.sort((a, b) => naturalSort(a.fileName, b.fileName)); // 파일명으로 정렬
              for (let i = 0; i < imageEntries.length; i++) {
                pagePaths.push(`doujin-menu://${bookId}/${i}`);
              }
              zipfile.close();
              resolve({
                success: true,
                data: pagePaths,
                title: book.title,
                is_favorite: book.is_favorite,
              });
            });

            zipfile.on("error", (zipErr) => {
              console.error(`[Main] Zip file error for ${bookPath}:`, zipErr);
              zipfile.close();
              reject({ success: false, error: "Error reading zip file" });
            });

            zipfile.readEntry(); // 첫 번째 엔트리 읽기 시작
          },
        );
      });
    } else {
      console.warn(
        `[Main] Unsupported book format for bookId: ${bookId}, path: ${bookPath}`,
      );
      return { success: false, error: "Unsupported book format" };
    }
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
    const mainQuery = buildFilteredQuery(filter, {
      aggregate: aggregateSortColumn(filter?.sortBy),
    });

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

    const sortBy = normalizeSortBy(filter?.sortBy);
    const sortOrder = normalizeSortOrder(filter?.sortOrder);

    const shuffleSql =
      sortBy === "random" ? seededShuffleOrderSql(filter?.randomSeed) : null;

    // 명시적 random 모드이거나, 시드 없는 랜덤 정렬이면 완전 랜덤 책으로 이동
    if (mode === "random" || (sortBy === "random" && !shuffleSql)) {
      const randomBook = await mainQuery
        .whereNot("sub.id", currentBookId)
        .orderByRaw("RANDOM()")
        .first();
      if (randomBook) {
        return {
          success: true,
          nextBookId: randomBook.id,
          nextBookTitle: randomBook.title,
        };
      }
      return { success: true, nextBookId: null };
    }

    // 시드 랜덤 정렬: 라이브러리 그리드와 동일한 해시 순서상 다음 책으로 이동
    // (랜덤에는 방향 개념이 없으므로 sortOrder는 무시하고 항상 해시 오름차순)
    if (sortBy === "random" && shuffleSql) {
      const currentHashSql = seededShuffleOrderSql(
        filter?.randomSeed,
        "Book.id",
      )!;
      const nextBook = await mainQuery
        .whereRaw(
          `(${shuffleSql}, sub.id) > ((SELECT ${currentHashSql} FROM Book WHERE Book.id = ?), ?)`,
          [currentBookId, currentBookId],
        )
        .orderByRaw(`${shuffleSql}, sub.id`)
        .first();
      if (nextBook) {
        return {
          success: true,
          nextBookId: nextBook.id,
          nextBookTitle: nextBook.title,
        };
      }
      return { success: true, nextBookId: null };
    }

    // Sequential mode
    const currentBook = await buildFilteredQuery(null, {
      aggregate: aggregateSortColumn(sortBy),
    })
      .where("sub.id", currentBookId)
      .first();
    if (!currentBook) {
      return { success: false, error: "Current book not found" };
    }

    if (sortBy === "hitomi_id") {
      // CAST(NULL AS INTEGER) = NULL 이라 0 비교로 매칭되지 않으므로, hitomi_id가 NULL인 책은
      // SQLite 정렬 규칙(asc=최소·맨 앞, desc=최대·맨 뒤)에 맞춰 별도 분기한다.
      const rawHitomiId = currentBook.hitomi_id;
      const isNullValue = rawHitomiId === null || rawHitomiId === undefined;
      if (isNullValue) {
        if (sortOrder === "desc") {
          // desc 그리드: 값 있는 책(CAST desc) → NULL 그룹(id desc). 다음은 같은 NULL 그룹 내 id가 더 작은 책.
          mainQuery
            .whereNull("sub.hitomi_id")
            .where("sub.id", "<", currentBookId);
          mainQuery.orderByRaw(
            "CAST(sub.hitomi_id AS INTEGER) DESC, sub.id DESC",
          );
        } else {
          // asc 그리드: NULL 그룹(id asc)이 맨 앞. 다음은 같은 NULL 그룹 내 id가 더 큰 책,
          // 또는 값 있는 모든 책(NULL이 가장 작으므로 뒤에 옴).
          mainQuery.where((builder) =>
            builder
              .whereNotNull("sub.hitomi_id")
              .orWhere((b) =>
                b
                  .whereNull("sub.hitomi_id")
                  .where("sub.id", ">", currentBookId),
              ),
          );
          mainQuery.orderByRaw(
            "CAST(sub.hitomi_id AS INTEGER) ASC, sub.id ASC",
          );
        }
      } else {
        const sortValue = Number(rawHitomiId);
        if (sortOrder === "desc") {
          mainQuery.where((builder) =>
            builder
              .where(db.raw("CAST(sub.hitomi_id AS INTEGER)"), "<", sortValue)
              .orWhere((b) =>
                b
                  .where(
                    db.raw("CAST(sub.hitomi_id AS INTEGER)"),
                    "=",
                    sortValue,
                  )
                  .where("sub.id", "<", currentBookId),
              )
              // CAST(NULL)은 NULL이라 위 비교 어느 쪽에도 참이 되지 않는다. 이 절이
              // 없으면 값 있는 책에서 NULL 그룹으로 넘어가지 못하고 이동이 끊긴다.
              // 아래 ORDER BY가 CAST DESC라 NULL이 뒤로 밀리므로, 값 있는 책이
              // 남아 있으면 그쪽이 먼저 선택된다.
              .orWhereNull("sub.hitomi_id"),
          );
          mainQuery.orderByRaw(
            "CAST(sub.hitomi_id AS INTEGER) DESC, sub.id DESC",
          );
        } else {
          mainQuery.where((builder) =>
            builder
              .where(db.raw("CAST(sub.hitomi_id AS INTEGER)"), ">", sortValue)
              .orWhere((b) =>
                b
                  .where(
                    db.raw("CAST(sub.hitomi_id AS INTEGER)"),
                    "=",
                    sortValue,
                  )
                  .where("sub.id", ">", currentBookId),
              ),
          );
          mainQuery.orderByRaw(
            "CAST(sub.hitomi_id AS INTEGER) ASC, sub.id ASC",
          );
        }
      }
    } else {
      const sortColumn = `sub.${sortBy}`;
      const sortValue = currentBook[sortBy];
      // 정렬 값이 NULL인 책(예: 작가/태그 메타데이터가 없는 책)도 커서 비교가 깨지지 않도록
      // NULL을 SQLite 정렬 규칙(asc=최소, desc=최대)에 맞춰 별도 분기로 처리한다.
      const isNullValue = sortValue === null || sortValue === undefined;
      if (sortOrder === "desc") {
        // desc 그리드 순서: 값 있는 책(col desc) → NULL 그룹(id desc)
        if (isNullValue) {
          // 현재 책이 NULL 그룹 → 다음은 같은 NULL 그룹 내 id가 더 작은 책뿐
          mainQuery.whereNull(sortColumn).where("sub.id", "<", currentBookId);
        } else {
          mainQuery.where((builder) =>
            builder
              .where(sortColumn, "<", sortValue)
              .orWhere((b) =>
                b
                  .where(sortColumn, "=", sortValue)
                  .where("sub.id", "<", currentBookId),
              )
              // NULL은 어떤 비교에도 참이 되지 않아 이 절이 없으면 값 있는 마지막
              // 책에서 NULL 그룹으로 넘어가지 못하고 이동이 끝나버린다.
              // 아래 ORDER BY가 col desc라 NULL이 뒤로 밀리므로, 값 있는 책이
              // 남아 있으면 그쪽이 먼저 선택된다.
              .orWhereNull(sortColumn),
          );
        }
        mainQuery.orderBy(sortColumn, "desc").orderBy("sub.id", "desc");
      } else {
        // asc 그리드 순서: NULL 그룹(id asc) → 값 있는 책(col asc)
        if (isNullValue) {
          // 현재 책이 NULL 그룹(맨 앞) → 다음은 같은 NULL 그룹 내 id가 더 큰 책,
          // 또는 정렬 값이 있는 모든 책(NULL이 가장 작으므로 뒤에 옴)
          mainQuery.where((builder) =>
            builder
              .whereNotNull(sortColumn)
              .orWhere((b) =>
                b.whereNull(sortColumn).where("sub.id", ">", currentBookId),
              ),
          );
        } else {
          mainQuery.where((builder) =>
            builder
              .where(sortColumn, ">", sortValue)
              .orWhere((b) =>
                b
                  .where(sortColumn, "=", sortValue)
                  .where("sub.id", ">", currentBookId),
              ),
          );
        }
        mainQuery.orderBy(sortColumn, "asc").orderBy("sub.id", "asc");
      }
    }

    const nextBook = await mainQuery.first();

    if (nextBook) {
      return {
        success: true,
        nextBookId: nextBook.id,
        nextBookTitle: nextBook.title,
      };
    } else {
      return { success: true, nextBookId: null };
    }
  } catch (error) {
    console.error("Failed to get next book:", error);
    return { success: false, error: (error as Error).message };
  }
};

export const handleGetPrevBook = async ({
  currentBookId,
  filter,
}: {
  currentBookId: number;
  filter: FilterParams | null;
}) => {
  try {
    const mainQuery = buildFilteredQuery(filter, {
      aggregate: aggregateSortColumn(filter?.sortBy),
    });
    const sortBy = normalizeSortBy(filter?.sortBy);
    const sortOrder = normalizeSortOrder(filter?.sortOrder);

    const shuffleSql =
      sortBy === "random" ? seededShuffleOrderSql(filter?.randomSeed) : null;

    // 시드 없는 랜덤 정렬이면 기존대로 완전 랜덤 책으로 이동
    if (sortBy === "random" && !shuffleSql) {
      const randomBook = await mainQuery
        .whereNot("sub.id", currentBookId)
        .orderByRaw("RANDOM()")
        .first();
      if (randomBook) {
        return {
          success: true,
          prevBookId: randomBook.id,
          prevBookTitle: randomBook.title,
        };
      }
      return { success: true, prevBookId: null };
    }

    // 시드 랜덤 정렬: 해시 순서상 이전 책으로 이동 (sortOrder 무시, 해시 내림차순으로 직전 탐색)
    if (sortBy === "random" && shuffleSql) {
      const currentHashSql = seededShuffleOrderSql(
        filter?.randomSeed,
        "Book.id",
      )!;
      const prevBook = await mainQuery
        .whereRaw(
          `(${shuffleSql}, sub.id) < ((SELECT ${currentHashSql} FROM Book WHERE Book.id = ?), ?)`,
          [currentBookId, currentBookId],
        )
        .orderByRaw(`${shuffleSql} DESC, sub.id DESC`)
        .first();
      if (prevBook) {
        return {
          success: true,
          prevBookId: prevBook.id,
          prevBookTitle: prevBook.title,
        };
      }
      return { success: true, prevBookId: null };
    }

    const currentBook = await buildFilteredQuery(null, {
      aggregate: aggregateSortColumn(sortBy),
    })
      .where("sub.id", currentBookId)
      .first();
    if (!currentBook) {
      return { success: false, error: "Current book not found" };
    }

    if (sortBy === "hitomi_id") {
      // hitomi_id가 NULL인 책도 커서 비교가 깨지지 않도록 SQLite 정렬 규칙에 맞춰 처리.
      const rawHitomiId = currentBook.hitomi_id;
      const isNullValue = rawHitomiId === null || rawHitomiId === undefined;
      if (isNullValue) {
        if (sortOrder === "desc") {
          // desc 그리드 역순 정렬로 first → 현재 직전.
          // 앞 = 값 있는 모든 책(NULL보다 앞) 또는 같은 NULL 그룹 내 id가 더 큰 책(desc 그리드에서 id가 클수록 앞).
          mainQuery.where((builder) =>
            builder
              .whereNotNull("sub.hitomi_id")
              .orWhere((b) =>
                b
                  .whereNull("sub.hitomi_id")
                  .where("sub.id", ">", currentBookId),
              ),
          );
          mainQuery.orderByRaw(
            "CAST(sub.hitomi_id AS INTEGER) ASC, sub.id ASC",
          );
        } else {
          // asc 그리드 역순 정렬로 first. 앞 = 같은 NULL 그룹 내 id가 더 작은 책뿐.
          mainQuery
            .whereNull("sub.hitomi_id")
            .where("sub.id", "<", currentBookId);
          mainQuery.orderByRaw(
            "CAST(sub.hitomi_id AS INTEGER) DESC, sub.id DESC",
          );
        }
      } else {
        const sortValue = Number(rawHitomiId);
        if (sortOrder === "desc") {
          mainQuery.where((builder) =>
            builder
              .where(db.raw("CAST(sub.hitomi_id AS INTEGER)"), ">", sortValue)
              .orWhere((b) =>
                b
                  .where(
                    db.raw("CAST(sub.hitomi_id AS INTEGER)"),
                    "=",
                    sortValue,
                  )
                  .where("sub.id", ">", currentBookId),
              ),
          );
          mainQuery.orderByRaw(
            "CAST(sub.hitomi_id AS INTEGER) ASC, sub.id ASC",
          );
        } else {
          mainQuery.where((builder) =>
            builder
              .where(db.raw("CAST(sub.hitomi_id AS INTEGER)"), "<", sortValue)
              .orWhere((b) =>
                b
                  .where(
                    db.raw("CAST(sub.hitomi_id AS INTEGER)"),
                    "=",
                    sortValue,
                  )
                  .where("sub.id", "<", currentBookId),
              )
              // CAST(NULL)은 NULL이라 위 비교 어느 쪽에도 참이 되지 않는다. 이 절이
              // 없으면 값 있는 책에서 NULL 그룹으로 넘어가지 못하고 이동이 끊긴다.
              // 아래 ORDER BY가 CAST DESC라 NULL이 뒤로 밀리므로, 값 있는 책이
              // 남아 있으면 그쪽이 먼저 선택된다.
              .orWhereNull("sub.hitomi_id"),
          );
          mainQuery.orderByRaw(
            "CAST(sub.hitomi_id AS INTEGER) DESC, sub.id DESC",
          );
        }
      }
    } else {
      const sortColumn = `sub.${sortBy}`;
      const sortValue = currentBook[sortBy];
      // 정렬 값이 NULL인 책도 커서 비교가 깨지지 않도록 SQLite 정렬 규칙에 맞춰 처리.
      const isNullValue = sortValue === null || sortValue === undefined;
      if (sortOrder === "desc") {
        // desc 그리드 순서: 값 있는 책(col desc) → NULL 그룹(id desc)
        if (isNullValue) {
          // 현재 책이 NULL 그룹 → 이전은 값 있는 모든 책(NULL보다 앞) 또는
          // 같은 NULL 그룹 내 id가 더 큰 책(desc 그리드에서 id가 클수록 앞)
          mainQuery.where((builder) =>
            builder
              .whereNotNull(sortColumn)
              .orWhere((b) =>
                b.whereNull(sortColumn).where("sub.id", ">", currentBookId),
              ),
          );
        } else {
          mainQuery.where((builder) =>
            builder
              .where(sortColumn, ">", sortValue)
              .orWhere((b) =>
                b
                  .where(sortColumn, "=", sortValue)
                  .where("sub.id", ">", currentBookId),
              ),
          );
        }
        mainQuery.orderBy(sortColumn, "asc").orderBy("sub.id", "asc");
      } else {
        // asc 그리드 순서: NULL 그룹(id asc) → 값 있는 책(col asc)
        if (isNullValue) {
          // 현재 책이 NULL 그룹(맨 앞) → 이전은 같은 NULL 그룹 내 id가 더 작은 책뿐
          mainQuery.whereNull(sortColumn).where("sub.id", "<", currentBookId);
        } else {
          mainQuery.where((builder) =>
            builder
              .where(sortColumn, "<", sortValue)
              .orWhere((b) =>
                b
                  .where(sortColumn, "=", sortValue)
                  .where("sub.id", "<", currentBookId),
              )
              // NULL은 어떤 비교에도 참이 되지 않아 이 절이 없으면 값 있는 첫
              // 책에서 NULL 그룹으로 되돌아가지 못한다. 아래 ORDER BY가 col desc라
              // NULL이 뒤로 밀리므로, 값 있는 책이 남아 있으면 그쪽이 먼저 선택된다.
              .orWhereNull(sortColumn),
          );
        }
        mainQuery.orderBy(sortColumn, "desc").orderBy("sub.id", "desc");
      }
    }

    const prevBook = await mainQuery.first();

    if (prevBook) {
      return {
        success: true,
        prevBookId: prevBook.id,
        prevBookTitle: prevBook.title,
      };
    } else {
      return { success: true, prevBookId: null };
    }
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
