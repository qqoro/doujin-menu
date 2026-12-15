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

export const emptySearchTerms = (): ExcludeTerms => ({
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
});

/** 값을 이름 그대로 모으는 접두어와 그 값이 들어갈 자리 */
const NAME_PREFIXES = {
  artist: "artistTerms",
  group: "groupTerms",
  type: "typeTerms",
  language: "languageTerms",
  series: "seriesTerms",
  character: "characterTerms",
  tag: "tagTerms",
} as const;

const SEARCH_PREFIXES = [
  "id",
  "page",
  "rating",
  ...Object.keys(NAME_PREFIXES),
].join("|");

const PREFIXED_TERM_REGEX = new RegExp(
  `(-?)(${SEARCH_PREFIXES}):(.+?)(?=\\s+(?!(?:-?(?:${SEARCH_PREFIXES})):)|\\s*-?(?:${SEARCH_PREFIXES}):|$)`,
  "g",
);

/**
 * 숫자만으로 이루어진 낱말인지. `id:`를 붙이지 않아도 히토미 ID로 찾아주려고
 * 쓴다. "1234567화"처럼 숫자에 글자가 붙은 건 제목으로 본다.
 */
export const isNumericTerm = (term: string): boolean => /^\d+$/.test(term);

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

const isGenderTag = (term: string) =>
  term.startsWith("male:") || term.startsWith("female:");

/** 검색어 문자열을 접두어별로 나눈다. 전체를 소문자로 바꿔 해석한다 */
export function parseSearchQuery(searchQuery: string): ParsedSearchTerms {
  const result: ParsedSearchTerms = {
    ...emptySearchTerms(),
    exclude: emptySearchTerms(),
  };

  if (!searchQuery) return result;

  const lowerCaseQuery = searchQuery.toLowerCase();
  const rawTitleTerms: string[] = [];
  const collectWords = (text: string) => {
    const trimmed = text.trim();
    if (trimmed) {
      rawTitleTerms.push(...trimmed.split(" ").filter((t) => t.length > 0));
    }
  };

  let lastIndex = 0;
  let match;

  while ((match = PREFIXED_TERM_REGEX.exec(lowerCaseQuery)) !== null) {
    const isNegated = match[1] === "-";
    const prefix = match[2];
    const value = match[3].trim();

    collectWords(lowerCaseQuery.substring(lastIndex, match.index));

    const target = isNegated ? result.exclude : result;
    if (prefix === "id") {
      const range = parseNumberRange(value);
      if (range) target.idRanges.push(range);
      else target.idTerms.push(value);
    } else if (prefix === "page" || prefix === "rating") {
      const range = parseNumberCondition(value);
      if (range) {
        target[prefix === "page" ? "pageRanges" : "ratingRanges"].push(range);
      }
    } else {
      target[NAME_PREFIXES[prefix as keyof typeof NAME_PREFIXES]].push(value);
    }
    lastIndex = PREFIXED_TERM_REGEX.lastIndex;
  }

  collectWords(lowerCaseQuery.substring(lastIndex));

  // male:/female:은 접두어 없이 쓰는 태그다
  for (const term of rawTitleTerms) {
    if (term.startsWith("-")) {
      const stripped = term.slice(1);
      if (isGenderTag(stripped)) {
        result.exclude.tagTerms.push(stripped);
      } else if (stripped) {
        result.exclude.titleTerms.push(stripped);
      }
    } else if (isGenderTag(term)) {
      result.tagTerms.push(term);
    } else {
      result.titleTerms.push(term);
    }
  }

  return result;
}
