import type { SeriesMatchGrade, SeriesRange } from "../../../types/ipc.js";
import {
  FINAL_VOLUME,
  readTitle,
  toNameKey,
  type TitleHalf,
  type TitleReading,
  type Volume,
} from "./titleReading.js";
import { UnionFind } from "./unionFind.js";

export interface GroupingBook {
  id: number;
  title: string;
  /** 작가 이름 */
  artists: string[];
}

export interface GroupingOptions {
  /** 어느 등급까지 시리즈로 볼지 */
  range: SeriesRange;
  /** 중복본을 뺀 서로 다른 권의 최소 수 */
  minBooks: number;
  preferKorean: boolean;
}

export interface SeriesGroup {
  name: string;
  grade: SeriesMatchGrade;
  /** 읽는 순서대로 */
  bookIds: number[];
}

interface Entry {
  book: GroupingBook;
  artists: string[];
  reading: TitleReading;
  volume: Volume | null;
  /** 번호로 묶인 시리즈에 부제만 보고 넣은 책 */
  isSubtitled: boolean;
}

// 작가를 모르면 짧은 이름은 우연히 겹치기 쉽다
const MIN_KEY_LENGTH_WITHOUT_ARTIST = 4;
const MIN_KEY_LENGTH = 2;
const MIN_SHARED_WORDS = 2;
const MIN_SHARED_RATIO = 0.5;
/** 로마자 기준 글자 수. 한글·한자는 한 글자를 둘로 센다 */
const MIN_SHARED_LENGTH = 11;

const HANGUL = /[가-힣]/;
const KIND_RANK = { main: 0, extra: 1, compilation: 2 } as const;
const PART_RANK = { first: 1, middle: 2, last: 3 } as const;

const pushTo = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/** 같은 권인지 가르는 값. 번호 없는 책은 1권으로 본다 */
const volumeToken = ({ reading, volume }: Entry) =>
  [
    reading.kind,
    volume?.start ?? 1,
    volume?.end ?? volume?.start ?? 1,
    volume?.part ?? "",
  ].join(":");

const byVolume = (a: Entry, b: Entry) => {
  const rank = ({ reading, volume, isSubtitled }: Entry) => {
    const kind = KIND_RANK[reading.kind];
    // 몇 권인지 모르는 부제는 번호 있는 권 뒤, 완결편 앞에 둔다
    if (isSubtitled) return [kind, FINAL_VOLUME - 1, 0, 0, 0];
    const start = volume?.start ?? 1;
    return [
      kind,
      start,
      (volume?.end ?? start) > start ? 1 : 0,
      volume?.part ? PART_RANK[volume.part] : 0,
      volume?.end ?? start,
    ];
  };
  const left = rank(a);
  const right = rank(b);
  const index = left.findIndex((value, i) => value !== right[i]);
  return index === -1 ? 0 : left[index] - right[index];
};

const byTitle = (a: Entry, b: Entry) =>
  a.book.title.localeCompare(b.book.title) || a.book.id - b.book.id;

const byReadingOrder = (a: Entry, b: Entry) =>
  byVolume(a, b) ||
  (a.isSubtitled
    ? byTitle(a, b)
    : // 무수정판 같은 꼬리표가 붙은 중복본이 뒤로 간다
      a.book.title.length - b.book.title.length || a.book.id - b.book.id);

/** 가장 많은 책에 나타난 이름. 같으면 먼저 나온 것 */
const mostCommonName = (names: { key: string; name: string }[]) => {
  const counts = new Map<string, { name: string; count: number }>();
  for (const { key, name } of names) {
    const seen = counts.get(key);
    if (seen) seen.count++;
    else counts.set(key, { name, count: 1 });
  }
  let best: { name: string; count: number } | null = null;
  for (const candidate of counts.values()) {
    if (!best || candidate.count > best.count) best = candidate;
  }
  return best?.name ?? null;
};

const namesOf = (entry: Entry, halves: TitleHalf[]) =>
  halves.flatMap((half) => {
    if (half.midVolume && entry.volume?.start === half.midVolume.number) {
      return [{ key: half.midVolume.nameKey, name: half.midVolume.name }];
    }
    const names = [{ key: half.nameKey, name: half.name }];
    if (half.baseKey !== half.nameKey) {
      names.push({ key: half.baseKey, name: half.baseName });
    }
    return names;
  });

const nameByWork = (entries: Entry[], preferKorean: boolean) => {
  const korean = preferKorean
    ? mostCommonName(
        entries.flatMap((entry) =>
          namesOf(
            entry,
            entry.reading.halves.filter((half) => HANGUL.test(half.name)),
          ),
        ),
      )
    : null;
  return (
    korean ??
    mostCommonName(
      entries.flatMap((entry) =>
        namesOf(entry, entry.reading.halves.slice(0, 1)),
      ),
    ) ??
    entries[0].book.title
  );
};

const wordsOf = (name: string) =>
  name
    .split(/\s+/)
    .map((raw) => ({
      raw,
      key: toNameKey(raw),
    }))
    .filter((word) => word.key);

type Word = ReturnType<typeof wordsOf>[number];

const halfWords = new WeakMap<TitleHalf, Word[]>();
/** 같은 제목을 여러 단계에서 낱말로 나누므로 한 번 나눈 것을 다시 쓴다 */
const wordsOfHalf = (half: TitleHalf) => {
  let words = halfWords.get(half);
  if (!words) halfWords.set(half, (words = wordsOf(half.name)));
  return words;
};

const sharedWords = (a: Word[], b: Word[]) => {
  let count = 0;
  while (
    count < a.length &&
    count < b.length &&
    a[count].key === b[count].key
  ) {
    count++;
  }
  return a.slice(0, count);
};

const lengthOf = (words: Word[]) =>
  words.reduce(
    (sum, { key }) => sum + key.length + (key.match(/\p{Lo}/gu)?.length ?? 0),
    0,
  );

const sharesOpening = (a: Word[], b: Word[]) => {
  const shared = sharedWords(a, b);
  return (
    shared.length >= MIN_SHARED_WORDS &&
    lengthOf(shared) >= MIN_SHARED_LENGTH &&
    lengthOf(shared) / Math.max(lengthOf(a), lengthOf(b)) >= MIN_SHARED_RATIO
  );
};

const nameByOpening = (entries: Entry[], preferKorean: boolean) => {
  const openingOf = (pick: (halves: TitleHalf[]) => TitleHalf | undefined) => {
    const all = entries
      .map((entry) => pick(entry.reading.halves))
      .filter((half) => half !== undefined)
      .map(wordsOfHalf);
    if (all.length < 2) return null;
    const shared = all.reduce(sharedWords);
    if (shared.length < MIN_SHARED_WORDS) return null;
    return shared
      .map(({ raw }) => raw)
      .join(" ")
      .replace(/[\s~\-:,]+$/, "");
  };
  const korean = () =>
    openingOf((halves) => halves.find((half) => HANGUL.test(half.name)));
  const original = () => openingOf((halves) => halves[0]);
  return (
    (preferKorean ? (korean() ?? original()) : (original() ?? korean())) ??
    nameByWork(entries, preferKorean)
  );
};

/** 작가가 같고 작품명이 같은 책끼리 잇는다 */
const linkByArtistAndWork = (entries: Entry[], links: UnionFind) => {
  const owners = new Map<string, number>();
  const link = (artist: string, key: string, index: number) => {
    const owner = owners.get(`${artist}\0${key}`);
    if (owner === undefined) owners.set(`${artist}\0${key}`, index);
    else links.union(owner, index);
  };

  entries.forEach(({ artists, reading }, index) => {
    for (const artist of artists) {
      for (const { nameKey, baseKey } of reading.halves) {
        if (nameKey.length >= MIN_KEY_LENGTH) link(artist, nameKey, index);
        if (baseKey !== nameKey) link(artist, baseKey, index);
      }
    }
  });

  // 제목 중간의 숫자는 앞부분이 같은 책이 따로 있을 때만 권으로 확정한다
  const mids = new Map<string, number[]>();
  entries.forEach(({ artists, reading }, index) => {
    if (reading.volume) return;
    for (const artist of artists) {
      for (const { midVolume } of reading.halves) {
        if (midVolume) pushTo(mids, `${artist}\0${midVolume.nameKey}`, index);
      }
    }
  });
  for (const [key, indexes] of mids) {
    const numberOf = (index: number) =>
      entries[index].reading.halves.find(
        ({ midVolume }) => midVolume && key.endsWith(`\0${midVolume.nameKey}`),
      )!.midVolume!.number;
    const owner = owners.get(key);
    const numbers = new Set(indexes.map(numberOf));
    if (owner === undefined && numbers.size < 2) continue;
    for (const index of indexes) {
      const number = numberOf(index);
      entries[index].volume = { start: number, end: number, part: null };
      links.union(owner ?? indexes[0], index);
    }
  }
};

/**
 * 작가를 모르는 책을 작품명이 완전히 같은 책에 잇는다.
 * 그 작품명을 쓰는 작가 쪽 묶음이 둘 이상이면 어느 쪽인지 알 수 없어 잇지 않는다.
 */
const linkWithoutArtist = (entries: Entry[], links: UnionFind) => {
  const known = new Map<string, number[]>();
  const unknown = new Map<string, number[]>();
  entries.forEach(({ artists, reading }, index) => {
    for (const { nameKey } of reading.halves) {
      if (nameKey.length < MIN_KEY_LENGTH_WITHOUT_ARTIST) continue;
      pushTo(artists.length > 0 ? known : unknown, nameKey, index);
    }
  });

  const owners = new Map<number, number[]>();
  for (const indexes of unknown.values()) {
    for (const index of indexes) links.union(indexes[0], index);
  }
  for (const [key, indexes] of unknown) {
    for (const owner of known.get(key) ?? []) {
      pushTo(owners, links.find(indexes[0]), links.find(owner));
    }
  }
  for (const [cluster, found] of owners) {
    if (new Set(found).size === 1) links.union(cluster, found[0]);
  }
};

interface NumberedSeries {
  name: string;
  grade: SeriesMatchGrade;
  members: Entry[];
}

/**
 * 번호로 묶인 시리즈에 들지 못한 책 중, 작품명 뒤에 부제만 더 붙었거나
 * 반대로 부제가 빠진 책을 그 시리즈에 넣는다. 앞부분이 겹치기만 하는 책은
 * 다른 작품일 수 있어 넣지 않는다.
 */
const attachSubtitled = (rest: Entry[], numbered: NumberedSeries[]) => {
  const names = new Map<string, NumberedSeries>();
  /** 작품명의 앞부분 → 그 작품명 중 가장 짧은 것 */
  const openings = new Map<
    string,
    { series: NumberedSeries; length: number }
  >();
  // 남은 책과 번호로 묶인 시리즈를 모두 가진 작가만 견준다
  const withRest = new Set(rest.flatMap(({ artists }) => artists));
  const shared = new Set(
    numbered
      .flatMap(({ members }) => members.flatMap(({ artists }) => artists))
      .filter((artist) => withRest.has(artist)),
  );
  const isComparable = ({ artists }: Entry) =>
    artists.some((artist) => shared.has(artist));
  const titlesOf = (entry: Entry) =>
    entry.artists.flatMap((artist) =>
      entry.reading.halves.map((half) => {
        const { midVolume } = half;
        const words =
          midVolume && entry.volume?.start === midVolume.number
            ? wordsOf(midVolume.name)
            : wordsOfHalf(half);
        const keyOf = (count: number) =>
          [artist, ...words.slice(0, count).map(({ key }) => key)].join("\0");
        return { words, keyOf };
      }),
    );
  const register = (entry: Entry, series: NumberedSeries) => {
    for (const { words, keyOf } of titlesOf(entry)) {
      const key = keyOf(words.length);
      if (!names.has(key)) names.set(key, series);
      const length = lengthOf(words);
      for (let count = MIN_SHARED_WORDS; count < words.length; count++) {
        const seen = openings.get(keyOf(count));
        if (!seen || length < seen.length) {
          openings.set(keyOf(count), { series, length });
        }
      }
    }
  };
  const findSeries = (entry: Entry) => {
    let best: {
      series: NumberedSeries;
      shared: number;
      isSubtitled: boolean;
    } | null = null;
    const offer = (
      series: NumberedSeries,
      shared: number,
      whole: number,
      isSubtitled: boolean,
    ) => {
      if (shared / whole < MIN_SHARED_RATIO) return;
      if (!best || shared > best.shared) best = { series, shared, isSubtitled };
    };
    for (const { words, keyOf } of titlesOf(entry)) {
      if (words.length < MIN_SHARED_WORDS) continue;
      const length = lengthOf(words);
      const longer = openings.get(keyOf(words.length));
      if (longer) offer(longer.series, length, longer.length, false);
      for (let count = words.length; count >= MIN_SHARED_WORDS; count--) {
        const series = names.get(keyOf(count));
        if (!series) continue;
        offer(
          series,
          lengthOf(words.slice(0, count)),
          length,
          count < words.length,
        );
        break;
      }
    }
    return best as {
      series: NumberedSeries;
      isSubtitled: boolean;
    } | null;
  };

  for (const series of numbered) {
    for (const entry of series.members) {
      if (isComparable(entry)) register(entry, series);
    }
  }
  // 부제 없는 첫 권이 들어오면 그 책을 다리 삼아 다른 부제도 이어진다
  const others = rest.filter((entry) => !isComparable(entry));
  let waiting = rest.filter(isComparable);
  for (;;) {
    const left = waiting.filter((entry) => {
      const found = findSeries(entry);
      if (!found) return true;
      entry.isSubtitled =
        found.isSubtitled && entry.volume?.start !== FINAL_VOLUME;
      found.series.members.push(entry);
      found.series.grade = "loose";
      register(entry, found.series);
      return false;
    });
    if (left.length === waiting.length) return [...others, ...left];
    waiting = left;
  }
};

/** 합본의 작품명 뒤에 부제가 더 붙은 책을 표시한다 */
const markSubtitled = (members: Entry[]) => {
  const works = members
    .filter(({ volume }) => (volume?.end ?? 0) > (volume?.start ?? 0))
    .flatMap(({ reading }) => reading.halves.map(wordsOfHalf));
  for (const entry of members) {
    entry.isSubtitled =
      entry.volume === null &&
      entry.reading.halves.some((half) => {
        const words = wordsOfHalf(half);
        return works.some(
          (work) =>
            work.length < words.length &&
            sharedWords(work, words).length === work.length,
        );
      });
  }
};

/** 같은 작가의 책 중 제목 앞부분이 같고 부제만 다른 것을 잇는다 */
const linkByOpening = (entries: Entry[]) => {
  // 같은 제목의 중복본을 먼저 한 덩어리로 만들어 서로 다른 책 수를 센다
  const copies = new UnionFind(entries.length);
  linkCopies(entries, copies);
  const links = new UnionFind(entries.length);
  entries.forEach((_, index) => links.union(copies.find(index), index));

  const byArtist = new Map<string, { index: number; words: Word[] }[]>();
  entries.forEach(({ artists, reading }, index) => {
    for (const artist of artists) {
      for (const half of reading.halves) {
        pushTo(byArtist, artist, { index, words: wordsOfHalf(half) });
      }
    }
  });
  for (const titles of byArtist.values()) {
    // 낱말 순으로 늘어놓으면 앞부분이 가장 많이 겹치는 책이 바로 옆에 온다
    const sorted = titles
      .map((title) => ({
        ...title,
        order: title.words.map(({ key }) => key).join(" "),
      }))
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
    for (let i = 1; i < sorted.length; i++) {
      if (sharesOpening(sorted[i - 1].words, sorted[i].words)) {
        links.union(sorted[i - 1].index, sorted[i].index);
      }
    }
  }
  return { links, copies };
};

const linkCopies = (entries: Entry[], copies: UnionFind) => {
  const seen = new Map<string, number>();
  entries.forEach((entry, index) => {
    for (const artist of entry.artists) {
      for (const { nameKey } of entry.reading.halves) {
        const key = `${artist}\0${nameKey}\0${volumeToken(entry)}`;
        const other = seen.get(key);
        if (other === undefined) seen.set(key, index);
        else copies.union(other, index);
      }
    }
  });
};

/** 책 목록에서 시리즈를 찾는다. 한 책은 많아야 한 시리즈에 들어간다 */
export function groupSeries(
  books: GroupingBook[],
  { range, minBooks, preferKorean }: GroupingOptions,
): SeriesGroup[] {
  const entries = books.map((book): Entry => {
    const reading = readTitle(book.title);
    return {
      book,
      artists: book.artists.map((name) => name.toLowerCase()),
      reading,
      volume: reading.volume,
      isSubtitled: false,
    };
  });
  const required = Math.max(2, minBooks);
  const numbered: NumberedSeries[] = [];

  const links = new UnionFind(entries.length);
  linkByArtistAndWork(entries, links);
  if (range !== "strict") linkWithoutArtist(entries, links);

  const grouped = new Set<Entry>();
  for (const indexes of links.getGroups().values()) {
    const members = indexes.map((index) => entries[index]);
    if (new Set(members.map(volumeToken)).size < required) continue;
    members.sort(byReadingOrder);
    for (const member of members) grouped.add(member);
    numbered.push({
      name: nameByWork(members, preferKorean),
      grade: members.some(({ artists }) => artists.length === 0)
        ? "likely"
        : "certain",
      members,
    });
  }

  const subtitled: SeriesGroup[] = [];
  if (range === "wide") {
    const rest = attachSubtitled(
      entries.filter(
        (entry) => entry.artists.length > 0 && !grouped.has(entry),
      ),
      numbered,
    );
    const { links: openings, copies } = linkByOpening(rest);
    for (const indexes of openings.getGroups().values()) {
      if (new Set(indexes.map((i) => copies.find(i))).size < required) continue;
      const members = indexes.map((index) => rest[index]);
      markSubtitled(members);
      members.sort((a, b) => byVolume(a, b) || byTitle(a, b));
      subtitled.push({
        name: nameByOpening(members, preferKorean),
        grade: "loose",
        bookIds: members.map(({ book }) => book.id),
      });
    }
  }
  return [
    ...numbered.map(({ name, grade, members }) => ({
      name,
      grade,
      bookIds: members.sort(byReadingOrder).map(({ book }) => book.id),
    })),
    ...subtitled,
  ];
}
