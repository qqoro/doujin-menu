import { describe, expect, it } from "vitest";
import { readTitle } from "../../../src/main/services/seriesDetection/titleReading.js";

const volumeOf = (title: string) => {
  const { volume } = readTitle(title);
  if (!volume) return null;
  const { start, end, part } = volume;
  return [start, end === start ? null : end, part];
};

describe("readTitle — 권", () => {
  it.each([
    // 끝 번호
    ["달빛 여관 2", [2, null, null]],
    ["Moonlit Inn 02", [2, null, null]],
    ["Moonlit Inn 2!", [2, null, null]],
    ["달빛여관2", [2, null, null]],
    ["Moonlit Inn -2-", [2, null, null]],
    ["Moonlit Inn ~Night2~", [2, null, null]],
    // 표기가 붙은 번호
    ["달빛 여관 제3권", [3, null, null]],
    ["달빛 여관 3화", [3, null, null]],
    ["Moonlit Inn Vol.3", [3, null, null]],
    ["Moonlit Inn Ch. 3", [3, null, null]],
    ["Moonlit Inn Part 3", [3, null, null]],
    ["Moonlit Inn NO.3", [3, null, null]],
    ["Moonlit Inn #3", [3, null, null]],
    ["Moonlit Inn (3)", [3, null, null]],
    ["Moonlit Inn ③", [3, null, null]],
    ["Moonlit Inn Dai 3-kai 'Opening Day'", [3, null, null]],
    ["Moonlit Inn III", [3, null, null]],
    ["Moonlit Inn 2nd!", [2, null, null]],
    ["Moonlit Inn Ⅳ", [4, null, null]],
    ["Moonlit Inn 1-wa", [1, null, null]],
    ["Moonlit Inn 2-tsume", [2, null, null]],
    // 부제 앞의 번호
    ["Moonlit Inn 2 ~Snow Night~", [2, null, null]],
    ["Moonlit Inn 2 - Snow Night", [2, null, null]],
    // 합본과 소수
    ["Moonlit Inn 2~4", [2, 4, null]],
    ["Moonlit Inn Ch. 1-4", [1, 4, null]],
    ["달빛 여관 1~4화", [1, 4, null]],
    ["Moonlit Inn 1.5", [1.5, null, null]],
    // 전·중·후편
    ["Moonlit Inn Zenpen", [null, null, "first"]],
    ["Moonlit Inn Chuuhen", [null, null, "middle"]],
    ["Moonlit Inn -Kouhen-", [null, null, "last"]],
    ["Moonlit Inn ~Jyouhen~", [null, null, "first"]],
    ["Moonlit Inn Kouhen - Full Moon", [null, null, "last"]],
    ["달빛 여관 후편", [null, null, "last"]],
    ["달빛 여관 (상)", [null, null, "first"]],
    ["달빛 여관 하권", [null, null, "last"]],
    ["月の宿 前編", [null, null, "first"]],
    ["달빛 여관 2 후편", [2, null, "last"]],
    // 한쪽에만 번호가 있는 제목
    ["Moonlit Inn (2) | 달빛 여관", [2, null, null]],
    ["Moonlit Inn | 달빛 여관 2", [2, null, null]],
    ["Moonlit Inn Saishuuwa | 달빛 여관 제6화", [6, null, null]],
    // 낱말로 적은 번호와 속편
    ["Moonlit Inn Phase. 02 | 달빛 여관 Phase. 02", [2, null, null]],
    ["Moonlit Inn Part Two", [2, null, null]],
    ["달빛 여관? Lv.2", [2, null, null]],
    ["Moonlit Inn Zoku", [2, null, null]],
    ["달빛 여관 속편", [2, null, null]],
    ["달빛 여관 2 속편", [2, null, null]],
    // +로 이은 합본
    ["Moonlit Inn 1+2", [1, 2, null]],
    ["Moonlit Inn 1＆2", [1, 2, null]],
    // 완결편은 모든 권 뒤
    ["Moonlit Inn Final", [9999, null, null]],
    ["Moonlit Inn Final Phase | 달빛 여관 Final Phase", [9999, null, null]],
    ["Moonlit Inn Kanketsuhen", [9999, null, null]],
    ["Moonlit Inn Kanketsu-hen", [9999, null, null]],
    ["달빛 여관 완결편", [9999, null, null]],
    ["달빛 여관 최종장", [9999, null, null]],
    ["Moonlit Inn 3 ~ Final Episode", [3, null, null]],
    // 구분자 없이 두 언어를 이어 적은 제목
    ["달빛 여관의 손님. 중 Moonlit Inn no Guest. Chuu", [null, null, "middle"]],
    ["달빛 여관의 밤 손님 1~3 Moonlit Inn no Guest", [1, 3, null]],
    ["Moonlit Inn no Guest. 3 달빛 여관의 손님 3", [3, null, null]],
    // 무수정판 표시는 권을 가리지 않는다
    ["Moonlit Inn 2 (decensored)", [2, null, null]],
  ])("%s", (title, expected) => {
    expect(volumeOf(title as string)).toEqual(expected);
  });

  it.each([
    ["달빛 여관"],
    ["U149 Night Shift"],
    ["C105 Bonus Book"],
    ["Model M200"],
    ["Lucky Night LV99"],
    ["Full Color 2020"],
    ["Stay 100 Nights to Leave"],
    ["100-nin no Guests"],
    ["Himitsu no Heya"],
    ["이세계 전하"],
    ["Moonlit Inn (39), Night Manager"],
    ["Final Night Story"],
    ["The Final Guest"],
    ["Zoku Moonlit Inn"],
    ["Part Time Guest"],
    ["Moonlit Inn 4P+ Night"],
  ])("권이 아닌 숫자·글자: %s", (title) => {
    expect(volumeOf(title)).toBeNull();
  });
});

describe("readTitle — 작품명", () => {
  it.each([
    ["Moonlit Inn 2 ~Snow Night~", ["Moonlit Inn"]],
    [
      "Moonlit Inn Kouhen - Full Moon | 달빛 여관 후편",
      ["Moonlit Inn", "달빛 여관"],
    ],
    ["Moonlit Inn 2 (decensored)", ["Moonlit Inn"]],
    ["달빛 여관 01", ["달빛 여관"]],
    ["Moonlit Inn ~Lesson2~", ["Moonlit Inn ~Lesson"]],
    ["Moonlit Inn Sono 2", ["Moonlit Inn"]],
    ["[Circle (Author)] Moonlit Inn 3 (Game) [Korean]", ["Moonlit Inn"]],
    ["달빛 여관 외전", ["달빛 여관"]],
    ["Moonlit Inn Soushuuhen", ["Moonlit Inn"]],
    ["Moonlit Inn Phase. 02", ["Moonlit Inn"]],
    ["Moonlit Inn Final Phase", ["Moonlit Inn"]],
    [
      "Moonlit Inn no Guest. 3 달빛 여관의 손님 3",
      ["Moonlit Inn no Guest.", "달빛 여관의 손님"],
    ],
    [
      "Moonlit Inn no Guest l 달빛 여관의 손님",
      ["Moonlit Inn no Guest", "달빛 여관의 손님"],
    ],
    // 영어 낱말이 섞인 한글 제목은 나누지 않는다
    ["Night Cafe 달빛 손님", ["Night Cafe 달빛 손님"]],
  ])("%s", (title, names) => {
    expect(readTitle(title).halves.map((half) => half.name)).toEqual(names);
  });

  it("띄어쓰기·기호·대소문자만 다른 작품명은 같은 키가 된다", () => {
    const key = (title: string) => readTitle(title).halves[0].nameKey;
    expect(key("Moonlit-Inn! 2")).toBe(key("moonlit inn 3"));
    expect(key("달빛 여관 2")).toBe(key("달빛여관3"));
  });

  it("로마자 장음과 조사 표기만 다른 작품명도 같은 키가 된다", () => {
    const key = (title: string) => readTitle(title).halves[0].nameKey;
    expect(key("Chōchō no Yado")).toBe(key("Chouchou no Yado"));
    expect(key("Yado wo Mamoru")).toBe(key("Yado o Mamoru"));
  });

  it("권이 없으면 부제를 뗀 이름도 알려 준다", () => {
    const [half] = readTitle("Moonlit Inn ~Snow Night~").halves;
    expect(half.nameKey).toBe("moonlitinnsnownight");
    expect(half.baseKey).toBe("moonlitinn");
  });

  it("괄호를 걷어 내면 남는 게 없는 제목은 괄호 안을 쓴다", () => {
    expect(readTitle("[달빛 여관]").halves[0].nameKey).toBe("달빛여관");
  });
});

describe("readTitle — 종류", () => {
  it.each([
    ["달빛 여관", "main"],
    ["달빛 여관 외전", "extra"],
    ["Moonlit Inn Omake", "extra"],
    ["Moonlit Inn Bangai Hen | 달빛 여관 번외편", "extra"],
    ["Moonlit Inn -epilogue-", "extra"],
    ["달빛 여관 총집편", "compilation"],
    ["Moonlit Inn Soushuuhen", "compilation"],
    // 작품명 자체가 그 낱말이면 종류로 보지 않는다
    ["Omake", "main"],
  ])("%s → %s", (title, kind) => {
    expect(readTitle(title).kind).toBe(kind);
  });
});
