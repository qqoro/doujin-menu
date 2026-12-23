import {
  hammingDistance,
  hexToBytes,
} from "../duplicateDetection/coverHash.js";

/**
 * 내 책의 표지와 히토미 썸네일을 같은 그림으로 보는 해밍 거리.
 *
 * 중복 정리의 4를 쓰면 안 된다. 그쪽은 같은 방식으로 줄인 썸네일끼리 비교하지만
 * 여기는 원본 첫 장과 히토미가 따로 줄인 썸네일을 비교해서, 같은 책인 184쌍 중
 * 절반이 5~10에 놓였다. 제목이 다른 12,852쌍은 99.7%가 13 이상이었다.
 */
export const LOOKUP_HAMMING_THRESHOLD = 10;

const MIN_PREFIX_LENGTH = 4;

const toKey = (title: string): string =>
  title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

const keysMatch = (a: string, b: string): boolean => {
  if (!a || !b) return false;
  if (a === b) return true;
  const length = Math.min(a.length, b.length);
  return (
    length >= MIN_PREFIX_LENGTH && a.slice(0, length) === b.slice(0, length)
  );
};

/**
 * 책 이름의 제목과 갤러리 제목이 같은 작품을 가리키는지.
 *
 * 파일명은 길이 제한으로 뒤가 잘려 있고 갤러리 제목은 "영문 | 한글"이라,
 * 기호를 지운 뒤 한쪽이 다른 쪽의 앞부분이면 같다고 본다. 이것만으로는 1권과
 * 2권이 같이 걸리므로 확정은 표지 비교가 맡는다.
 */
export const titlesMatch = (
  bookTitles: readonly string[],
  galleryTitle: string,
): boolean => {
  const galleryKeys = galleryTitle.split("|").map(toKey);
  return bookTitles
    .map(toKey)
    .some((bookKey) => galleryKeys.some((key) => keysMatch(bookKey, key)));
};

export interface MatchCandidate {
  id: number;
  pageCount: number;
  coverHash: string | null;
}

/** 두 표지 해시가 같은 그림인지. 한쪽이라도 없으면 아니다 */
export const isSameCover = (a: string | null, b: string | null): boolean => {
  const first = a ? hexToBytes(a) : null;
  const second = b ? hexToBytes(b) : null;
  return (
    first !== null &&
    second !== null &&
    hammingDistance(first, second) <= LOOKUP_HAMMING_THRESHOLD
  );
};

/**
 * 제목이 맞은 후보들 가운데 이 책인 것을 하나 고른다. 표지가 맞는 후보가 없으면 null.
 *
 * 표지가 맞는 후보가 여럿인 것은 같은 번역이 여러 번 올라온 경우라 어느 것을
 * 골라도 작가와 태그가 거의 같다. 쪽수가 가장 가까운 것, 그것도 같으면 가장
 * 나중에 올라온 것으로 정한다.
 */
export const pickCandidate = (
  book: { pageCount: number; coverHash: string | null },
  candidates: readonly MatchCandidate[],
): number | null => {
  const pageGap = (candidate: MatchCandidate) =>
    Math.abs(candidate.pageCount - book.pageCount);
  const [best] = candidates
    .filter((candidate) => isSameCover(book.coverHash, candidate.coverHash))
    .sort((a, b) => pageGap(a) - pageGap(b) || b.id - a.id);
  return best?.id ?? null;
};
