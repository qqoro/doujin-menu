import { preprocessTitle } from "./titlePreprocessor.js";

export type VolumePart = "first" | "middle" | "last";

/** 합본이면 end가 start보다 크다. 전·중·후편만 적힌 제목은 start·end가 null이다 */
export interface Volume {
  start: number | null;
  end: number | null;
  part: VolumePart | null;
}

export type BookKind = "main" | "extra" | "compilation";

/** "영문 | 한글" 제목의 한쪽. 구분자가 없는 제목은 하나뿐이다 */
export interface TitleHalf {
  /** 권·종류·판본 표시를 뗀 작품명 */
  name: string;
  nameKey: string;
  /** 권 표기가 없을 때 부제까지 뗀 이름. 부제가 없으면 name과 같다 */
  baseName: string;
  baseKey: string;
  /**
   * 구분 기호 없이 제목 중간에 놓인 숫자. "2 Snow Night"의 2가 권인지는 제목
   * 하나로 알 수 없어, 앞부분이 같은 다른 책이 있을 때만 권으로 쓴다
   */
  midVolume: { name: string; nameKey: string; number: number } | null;
}

export interface TitleReading {
  halves: TitleHalf[];
  volume: Volume | null;
  kind: BookKind;
}

/** 최종화는 몇 권인지 몰라도 모든 권 뒤에 온다 */
export const FINAL_VOLUME = 9999;

const NUMBER = String.raw`(?<!\d)\d{1,3}(?:\.\d)?(?!\d)`;
const RANGE = String.raw`(?<start>${NUMBER})(?:\s*[~+&-]\s*(?<end>${NUMBER}))?`;

const PARTS: Record<VolumePart, string> = {
  first: String.raw`zenpen|jy?ouhen|joukan|前[編篇]|上[巻編篇]|[전상][편권]`,
  middle: String.raw`chuu?hen|chuukan|中[巻編篇]|중[편권]`,
  last: String.raw`kouhen|gehen|gekan|後[編篇]|下[巻編篇]|[후하][편권]`,
};
// 한 글자 표기는 다른 낱말과 헷갈려 제목 끝에 홀로 있을 때만 인정한다
const SHORT_PARTS: Record<VolumePart, string> = {
  first: "jou|[상전上前]",
  middle: "chuu|[중中]",
  last: "ge|[하후下後]",
};
const ANY_PART = Object.values(PARTS).join("|");

const EXTRA = String.raw`외전|번외편?|오마케|특별편|에필로그|omake|extra|epilogue|side\s+story|bangai(?:\s*hen)?|番外[編篇]|おまけ`;
const COMPILATION = String.raw`총집편?|soushuu?hen|総集[編篇]`;
const MARKER = String.raw`vol(?:ume)?|v|chapter|ch|part|pt|phase|episode|ep|act|sono`;
const FINAL_WORDS = String.raw`saishuu[\s\-]?(?:wa|kai|shou|hen)|kanketsu[\s\-]?hen|최종[화편장]|완결편|最終[話回章編]|完結[編篇]`;
const FINAL_ENGLISH = String.raw`finale?(?:\s+(?:phase|episode|chapter|part|volume|act|stage))?`;
const SEQUEL = String.raw`zoku(?:[\s\-]?hen)?|속편|続[編篇]?`;
const NUMBER_WORDS = [
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];

/** 번호 뒤에 이것이 와야 권으로 본다: 제목 끝, 부제 시작, 다른 권·종류 표기 */
const AFTER = String.raw`(?=\s*[!?.~\-)\]"']*\s*$|\s+[~\-:(\["'『「]|:\s|\s+(?:${ANY_PART}|${EXTRA}|${COMPILATION}|${FINAL_WORDS}|${FINAL_ENGLISH}|${SEQUEL}|(?:${MARKER})\.?\s*\d))`;

const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
const CIRCLED_NUMBER = new RegExp(`[${CIRCLED}]`);
/** "Ⅳ"처럼 한 글자로 된 로마 숫자 */
const ROMAN_CHARS = /[Ⅰ-Ⅻ]/g;
const ROMAN_VALUE: Record<string, number> = {
  II: 2,
  III: 3,
  IV: 4,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
};

const ROMAN_NUMBER = new RegExp(
  String.raw`(?<=\s)(?:${Object.keys(ROMAN_VALUE).join("|")})(?=\s*$|\s+[~\-:(])`,
);

/** 표기가 붙어 있어 100이 넘어도 권으로 볼 수 있는 번호 */
const MARKED_NUMBERS = [
  new RegExp(
    String.raw`(?<![\p{L}\p{N}])(?:(?:${MARKER})\.?|no\.)\s*${RANGE}(?!\p{L})`,
    "iu",
  ),
  new RegExp(
    String.raw`(?:제\s*)?${RANGE}\s*(?:권|화|부|편|話|巻)(?!\p{L})`,
    "iu",
  ),
  new RegExp(String.raw`#\s*${RANGE}`, "u"),
  new RegExp(
    String.raw`(?<!\p{L})dai\s*${RANGE}\s*-?\s*(?:kai|kan|wa|shou)(?!\p{L})`,
    "iu",
  ),
];

/** 숫자만 덩그러니 있는 번호. 연도·호실 같은 숫자를 피하려고 두 자리까지만 본다 */
const BARE_NUMBERS = [
  new RegExp(String.raw`\(\s*${RANGE}\s*\)${AFTER}`, "iu"),
  new RegExp(String.raw`(?<=[\s\-~_:.!?)\]])${RANGE}${AFTER}`, "iu"),
  new RegExp(
    String.raw`(?<=\s)${RANGE}-(?:wa|kan|tsume|ninme)(?!\p{L})${AFTER}`,
    "iu",
  ),
  // "LV99"는 고유 명칭일 수 있어 점이 있는 것만 본다
  new RegExp(String.raw`(?<!\p{L})lv\.\s*${RANGE}${AFTER}`, "iu"),
  // 앞 낱말에 붙은 번호. C105·U149·LV99처럼 대문자 약칭에 붙은 것은 고유 명칭이다
  new RegExp(String.raw`(?<=[\p{Ll}\p{Lo}]|\p{Lu}{3})${RANGE}${AFTER}`, "u"),
];

const ORDINAL = /(?<=\s)(?<start>\d{1,2})(?:nd|rd|th)(?=\s*[!?.]*\s*$)/iu;
const FINAL = new RegExp(
  // 영어 final은 "Final Night"처럼 작품명에도 흔해 제목 끝이나 부제 앞에서만 본다
  String.raw`(?<!\p{L})(?:(?:${FINAL_WORDS})(?!\p{L})|(?:${FINAL_ENGLISH})(?=[\s!?.~\-)]*$|\s+[~\-:(]))`,
  "iu",
);
const SEQUEL_AT_END = new RegExp(
  String.raw`(?<!\p{L})(?:${SEQUEL})(?=[\s!?.~\-)]*$)`,
  "iu",
);
const WORD_NUMBER = new RegExp(
  String.raw`(?<!\p{L})(?:${MARKER})\.?\s+(?<word>${NUMBER_WORDS.join("|")})(?!\p{L})`,
  "iu",
);
const MID_NUMBER = /(?<=\s)(?<start>\d{1,2}(?:\.\d)?)(?=\s+\p{L})/u;

const PART_PATTERNS = (["first", "middle", "last"] as const).map((part) => ({
  part,
  long: new RegExp(
    String.raw`(?<![\p{L}\p{N}])(?:${PARTS[part]})(?!\p{L})`,
    "iu",
  ),
  short: new RegExp(
    String.raw`(?:(?<=[\s.])|\()(?:${SHORT_PARTS[part]})\)?(?=\s*$)`,
    "iu",
  ),
}));

const KIND_AT_END = (
  [
    ["extra", EXTRA],
    ["compilation", COMPILATION],
  ] as const
).map(([kind, words]) => ({
  kind,
  pattern: new RegExp(
    String.raw`(?<![\p{L}\p{N}])(?:${words})[\s\-~!)]*$`,
    "iu",
  ),
}));
const EXTRA_AT_START = new RegExp(String.raw`^\s+(?:${EXTRA})(?!\p{L})`, "iu");

const VOLUME_ONLY = new RegExp(
  String.raw`^\s*(?:${RANGE}|${ANY_PART}|${Object.values(SHORT_PARTS).join("|")}|${FINAL_WORDS}|${FINAL_ENGLISH}|${SEQUEL})\s*$`,
  "iu",
);

const toKey = (text: string) =>
  text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * 작품명이 같은지 견줄 때 쓰는 키.
 * 장음(ō·ou, uu)과 조사(wo·o)는 올린 사람마다 달리 적는다.
 */
export const toNameKey = (text: string) =>
  toKey(
    text
      .replace(/[À-ɏ]/g, (char) => char.normalize("NFD")[0])
      .replace(/(?<!\p{L})wo(?!\p{L})/giu, "o"),
  )
    .replace(/ou/g, "o")
    .replace(/uu/g, "u");

const trimName = (text: string) =>
  text.replace(/^[\s\-~\])}:,]+/, "").replace(/[\s\-~:,_#([{'"『「]+$/, "");

/** 권 번호가 아닌 괄호 묶음을 걷어 낸다. `(decensored)`·`[Korean]`은 판본 표시다 */
const dropBrackets = (text: string) => {
  const dropped = text
    .replace(/[[({<【]([^\]})>】]*)[\]})>】]/g, (whole, inner: string) =>
      VOLUME_ONLY.test(inner) ? whole : " ",
    )
    .replace(/\s+/g, " ")
    .trim();
  return toKey(dropped) ? dropped : text;
};

const countWords = (text: string, word: RegExp) =>
  text.split(/\s+/).filter((part) => word.test(part)).length;

/**
 * 제목을 언어별로 나눈다. 구분자 없이 로마자와 한글 제목을 이어 적은 것도
 * 나누되, 한두 낱말만 다른 언어인 제목은 그대로 둔다.
 */
const splitLanguages = (text: string): string[] => {
  if (text.includes("|")) return text.split("|");
  const match =
    text.match(/^(?<latin>[^가-힣]+)\s(?<hangul>[가-힣][^A-Za-z]*)$/) ??
    text.match(/^(?<hangul>[^A-Za-z]+)\s(?<latin>[A-Za-z][^가-힣]*)$/);
  if (!match) return [text];
  const { latin, hangul } = match.groups!;
  if (countWords(latin, /[A-Za-z]/) < 3 || countWords(hangul, /[가-힣]/) < 2) {
    return [text];
  }
  // "|" 대신 비슷하게 생긴 l을 쓴 제목이 있다
  return [latin.replace(/\s[lIㅣ]\s*$/, ""), hangul];
};

interface Found {
  index: number;
  length: number;
  volume: Volume;
}

const fromMatch = (match: RegExpMatchArray, max: number): Found | null => {
  const start = Number(match.groups?.start);
  const rawEnd = match.groups?.end;
  const end = rawEnd === undefined ? start : Number(rawEnd);
  if (start > max || end > max) return null;
  return {
    index: match.index!,
    length: match[0].length,
    // "4-2"처럼 줄어드는 범위는 합본이 아니다
    volume: { start, end: Math.max(start, end), part: null },
  };
};

const findPart = (text: string): Found | null => {
  for (const { part, long, short } of PART_PATTERNS) {
    const match = text.match(long) ?? text.match(short);
    if (match) {
      return {
        index: match.index!,
        length: match[0].length,
        volume: { start: null, end: null, part },
      };
    }
  }
  return null;
};

const findVolume = (text: string): Found | null => {
  const found: Found[] = [];
  const add = (candidate: Found | null) => {
    if (candidate && toKey(text.slice(0, candidate.index))) {
      found.push(candidate);
    }
  };

  for (const pattern of MARKED_NUMBERS) {
    const match = text.match(pattern);
    if (match) add(fromMatch(match, 999));
  }
  for (const pattern of BARE_NUMBERS) {
    const match = text.match(pattern);
    if (match) add(fromMatch(match, 99));
  }
  const ordinal = text.match(ORDINAL);
  if (ordinal) add(fromMatch(ordinal, 99));

  const word = text.match(WORD_NUMBER);
  if (word) {
    const number = NUMBER_WORDS.indexOf(word.groups!.word.toLowerCase()) + 1;
    add({
      index: word.index!,
      length: word[0].length,
      volume: { start: number, end: number, part: null },
    });
  }

  const index = text.search(CIRCLED_NUMBER);
  if (index !== -1) {
    const number = CIRCLED.indexOf(text[index]) + 1;
    add({
      index,
      length: 1,
      volume: { start: number, end: number, part: null },
    });
  }
  const roman = text.match(ROMAN_NUMBER);
  if (roman) {
    const number = ROMAN_VALUE[roman[0]];
    add({
      index: roman.index!,
      length: roman[0].length,
      volume: { start: number, end: number, part: null },
    });
  }
  const final = text.match(FINAL);
  if (final) {
    add({
      index: final.index!,
      length: final[0].length,
      volume: { start: FINAL_VOLUME, end: FINAL_VOLUME, part: null },
    });
  }
  const sequel = text.match(SEQUEL_AT_END);
  if (sequel) {
    add({
      index: sequel.index!,
      length: sequel[0].length,
      volume: { start: 2, end: 2, part: null },
    });
  }
  add(findPart(text));

  if (found.length === 0) return null;
  const first = found.reduce((a, b) => (b.index < a.index ? b : a));
  if (first.volume.part === null) {
    const rest = text.slice(first.index + first.length);
    const part = findPart(rest);
    if (part && !toKey(rest.slice(0, part.index))) {
      first.volume.part = part.volume.part;
    }
  }
  return first;
};

/** 이름 끝에 붙은 외전·총집편 표시를 떼어 낸다 */
const splitKind = (name: string): { name: string; kind: BookKind } => {
  for (const { kind, pattern } of KIND_AT_END) {
    const match = name.match(pattern);
    if (match && toKey(name.slice(0, match.index)).length >= 2) {
      return { name: trimName(name.slice(0, match.index)), kind };
    }
  }
  return { name, kind: "main" };
};

const readHalf = (text: string) => {
  const found = findVolume(text);
  const split = splitKind(trimName(found ? text.slice(0, found.index) : text));
  let kind = split.kind;
  if (found && kind === "main") {
    // "달빛 여관 2 외전"처럼 번호 뒤에 종류가 적힌 제목
    const rest = text.slice(found.index + found.length);
    if (EXTRA_AT_START.test(rest)) kind = "extra";
  }

  const name = split.name;
  const nameKey = toNameKey(name);
  let baseName = name;
  if (!found) {
    const delimiter = name.search(/\s+[~\-–—:]|:\s/);
    const cut = delimiter > 0 ? trimName(name.slice(0, delimiter)) : "";
    if (toKey(cut).length >= 2) baseName = cut;
  }

  let midVolume: TitleHalf["midVolume"] = null;
  const mid = found ? null : name.match(MID_NUMBER);
  if (mid) {
    const midName = trimName(name.slice(0, mid.index));
    if (toKey(midName).length >= 4) {
      midVolume = {
        name: midName,
        nameKey: toNameKey(midName),
        number: Number(mid.groups!.start),
      };
    }
  }

  const half: TitleHalf = {
    name,
    nameKey,
    baseName,
    baseKey: toNameKey(baseName),
    midVolume,
  };
  return { half, volume: found?.volume ?? null, kind };
};

/** 제목 하나에서 작품명·권·종류를 읽는다 */
export function readTitle(title: string): TitleReading {
  const text = dropBrackets(
    preprocessTitle(title).replace(ROMAN_CHARS, (char) =>
      char.normalize("NFKC"),
    ),
  );
  const read = splitLanguages(text)
    .map((half) => half.trim())
    .filter((half) => toKey(half))
    .map(readHalf);

  const volumes = read
    .map((half) => half.volume)
    .filter((volume): volume is Volume => volume !== null);
  return {
    halves: read.map(({ half }) => half),
    // 한쪽은 "최종화", 다른 쪽은 "제6화"면 번호를 아는 쪽을 쓴다
    volume:
      volumes.find(({ start }) => start !== null && start !== FINAL_VOLUME) ??
      volumes[0] ??
      null,
    kind: read.find(({ kind }) => kind !== "main")?.kind ?? "main",
  };
}
