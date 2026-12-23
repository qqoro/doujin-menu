import { describe, expect, it } from "vitest";
import {
  LOOKUP_HAMMING_THRESHOLD,
  pickCandidate,
  titlesMatch,
} from "../../../../src/main/services/infoLookup/candidateMatch.js";

/** 0000000000000000에서 아래쪽 비트를 n개 켠 해시 */
const hashWithBits = (count: number) =>
  ((1n << BigInt(count)) - 1n).toString(16).padStart(16, "0");

const BOOK = { pageCount: 28, coverHash: hashWithBits(0) };

describe("제목 비교", () => {
  it("기호와 대소문자, 전각 문자를 무시한다", () => {
    expect(titlesMatch(["Natsu no Hon!"], "NATSU NO HON")).toBe(true);
    expect(titlesMatch(["Ｎatsu no Hon"], "Natsu no Hon")).toBe(true);
  });

  it("갤러리 제목의 영문과 한글 어느 쪽과 맞아도 된다", () => {
    expect(titlesMatch(["여름의 책"], "Natsu no Hon | 여름의 책")).toBe(true);
    expect(titlesMatch(["Natsu no Hon"], "Natsu no Hon | 여름의 책")).toBe(
      true,
    );
  });

  it("파일명이 길이 제한으로 잘렸어도 앞부분이 같으면 맞다", () => {
    expect(
      titlesMatch(["Natsu no Hon to Aki"], "Natsu no Hon to Aki no Hon"),
    ).toBe(true);
  });

  it("다른 제목은 맞지 않는다", () => {
    expect(titlesMatch(["Natsu no Hon"], "Fuyu no Hon")).toBe(false);
  });

  it("세 글자 이하는 전체가 같을 때만 맞다", () => {
    expect(titlesMatch(["AAA"], "AAA")).toBe(true);
    expect(titlesMatch(["AAA"], "AAA Kouhen")).toBe(false);
  });
});

describe("후보 고르기", () => {
  it("표지가 맞는 후보가 하나면 쪽수가 달라도 고른다", () => {
    const candidates = [
      { id: 1, pageCount: 30, coverHash: hashWithBits(3) },
      { id: 2, pageCount: 28, coverHash: hashWithBits(40) },
    ];
    expect(pickCandidate(BOOK, candidates)).toBe(1);
  });

  it("거리가 기준과 같으면 맞고 하나 넘으면 아니다", () => {
    const at = {
      id: 1,
      pageCount: 28,
      coverHash: hashWithBits(LOOKUP_HAMMING_THRESHOLD),
    };
    const over = {
      ...at,
      coverHash: hashWithBits(LOOKUP_HAMMING_THRESHOLD + 1),
    };
    expect(pickCandidate(BOOK, [at])).toBe(1);
    expect(pickCandidate(BOOK, [over])).toBeNull();
  });

  it("표지가 맞는 후보가 여럿이면 쪽수까지 같은 하나를 고른다", () => {
    const candidates = [
      { id: 1, pageCount: 30, coverHash: hashWithBits(1) },
      { id: 2, pageCount: 28, coverHash: hashWithBits(2) },
    ];
    expect(pickCandidate(BOOK, candidates)).toBe(2);
  });

  it("쪽수가 같은 것이 없으면 가장 가까운 것을 고른다", () => {
    const candidates = [
      { id: 1, pageCount: 40, coverHash: hashWithBits(1) },
      { id: 2, pageCount: 30, coverHash: hashWithBits(2) },
    ];
    expect(pickCandidate(BOOK, candidates)).toBe(2);
  });

  it("쪽수로도 갈리지 않으면 나중에 올라온 것을 고른다", () => {
    const candidates = [
      { id: 1, pageCount: 28, coverHash: hashWithBits(1) },
      { id: 2, pageCount: 28, coverHash: hashWithBits(2) },
    ];
    expect(pickCandidate(BOOK, candidates)).toBe(2);
  });

  it("제목과 쪽수가 맞아도 표지가 다르면 고르지 않는다", () => {
    expect(
      pickCandidate(BOOK, [
        { id: 1, pageCount: 28, coverHash: hashWithBits(40) },
      ]),
    ).toBeNull();
  });

  it("책이나 후보의 표지 해시가 없으면 고르지 않는다", () => {
    const candidate = { id: 1, pageCount: 28, coverHash: hashWithBits(0) };
    expect(pickCandidate({ ...BOOK, coverHash: null }, [candidate])).toBeNull();
    expect(pickCandidate(BOOK, [{ ...candidate, coverHash: null }])).toBeNull();
  });
});
