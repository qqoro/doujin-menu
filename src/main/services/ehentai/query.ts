/**
 * 다운로더 검색어(hitomi 문법)를 EX 검색 파라미터로 바꾼다.
 *
 * - `tag:` → `other:` (hitomi의 성별 없는 태그)
 * - `id:` → `gid:`
 * - `language:japanese` → 번역본과 영어·중국어·한국어 원본을 뺀다.
 *   e-hentai는 일본어 원본에 언어 태그를 달지 않는다. `-language:translated`만으로는
 *   영어 원본·AI 이미지 묶음·언어 없는 Misc까지 섞여 나와서(스파이크 실측) 흔한 원본
 *   언어도 함께 뺀다. `-language:japanese`는 반대로 번역본만 남긴다.
 */

/** EX의 f_cats는 "숨길 분류"를 비트로 켠 값이다 */
export const EH_CATEGORY_BITS = {
  misc: 1,
  doujinshi: 2,
  manga: 4,
  artistcg: 8,
  gamecg: 16,
  imageset: 32,
  cosplay: 64,
  asianporn: 128,
  nonh: 256,
  western: 512,
} as const;

export const EH_ALL_CATEGORIES = 1023;

export type EhSearchResult =
  { ok: true; fSearch: string; fCats: number } | { ok: false; reason: string };

const NAMESPACE_MAP: Record<string, string> = {
  artist: "artist",
  group: "group",
  character: "character",
  female: "female",
  male: "male",
  language: "language",
  series: "parody",
  tag: "other",
};

const NOT_JAPANESE = ["translated", "english", "chinese", "korean"] as const;

const quoted = (namespace: string, name: string) =>
  `${namespace}:"${name.replace(/_/g, " ")}"$`;

export const toEhSearch = (query: string): EhSearchResult => {
  const terms: string[] = [];
  let includeBits = 0;
  let excludeBits = 0;

  for (const token of query.trim().split(/\s+/).filter(Boolean)) {
    const negative = token.startsWith("-");
    const body = negative ? token.slice(1) : token;
    const colonIndex = body.indexOf(":");
    const sign = negative ? "-" : "";

    if (colonIndex <= 0) {
      terms.push(token);
      continue;
    }

    const prefix = body.slice(0, colonIndex);
    const name = body.slice(colonIndex + 1);

    if (prefix === "type") {
      const bit = EH_CATEGORY_BITS[name as keyof typeof EH_CATEGORY_BITS];
      if (bit === undefined) {
        return {
          ok: false,
          reason: `통합 모드에서 지원하지 않는 분류입니다: ${name}`,
        };
      }
      if (negative) excludeBits |= bit;
      else includeBits |= bit;
      continue;
    }

    if (prefix === "id") {
      terms.push(`${sign}gid:${name}`);
      continue;
    }

    if (prefix === "language" && name === "japanese") {
      if (negative) {
        terms.push(quoted("language", "translated"));
      } else {
        for (const excluded of NOT_JAPANESE) {
          terms.push(`-${quoted("language", excluded)}`);
        }
      }
      continue;
    }

    const namespace = NAMESPACE_MAP[prefix];
    terms.push(namespace ? `${sign}${quoted(namespace, name)}` : token);
  }

  const fCats =
    (includeBits ? EH_ALL_CATEGORIES & ~includeBits : 0) | excludeBits;

  return { ok: true, fSearch: terms.join(" "), fCats };
};
