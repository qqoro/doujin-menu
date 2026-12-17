import { describe, expect, it } from "vitest";
import {
  groupSeries,
  type GroupingOptions,
} from "../../../src/main/services/seriesDetection/seriesGrouping.js";

/** "제목 @작가,작가" 목록을 묶어, 제목만 남긴 결과로 돌려준다 */
const group = (lines: string[], options: Partial<GroupingOptions> = {}) => {
  const books = lines.map((line, index) => {
    const [title, artists = ""] = line.split(" @");
    return {
      id: index + 1,
      title,
      artists: artists.split(",").filter(Boolean),
    };
  });
  return groupSeries(books, {
    range: "wide",
    minBooks: 2,
    preferKorean: false,
    ...options,
  }).map((series) => ({
    name: series.name,
    grade: series.grade,
    titles: series.bookIds.map((id) => books[id - 1].title),
  }));
};

describe("groupSeries — 시리즈가 되는 묶음", () => {
  it.each<[string, string[], string]>([
    ["번호", ["달빛 여관 1 @a", "달빛 여관 2 @a"], "certain"],
    ["번호 없는 첫 권", ["달빛 여관 @a", "달빛 여관 2 @a"], "certain"],
    [
      "첫 권에만 부제",
      ["Moonlit Inn ~Snow Night~ @a", "Moonlit Inn 2 @a"],
      "certain",
    ],
    [
      "한글 제목만 있는 권",
      ["Moonlit Inn 2 | 달빛 여관 2 @a", "달빛여관 3 @a"],
      "certain",
    ],
    [
      "한글 번역이 다른 권",
      ["Moonlit Inn 2 | 달빛 여관 2 @a", "Moonlit Inn 3 | 월광 여인숙 3 @a"],
      "certain",
    ],
    [
      "전·중·후편",
      [
        "Moonlit Inn Zenpen @a",
        "Moonlit Inn Chuuhen @a",
        "Moonlit Inn Kouhen @a",
      ],
      "certain",
    ],
    ["공저", ["달빛 여관 1 @a,b", "달빛 여관 2 @b,c"], "certain"],
    [
      "번호 뒤에 구분 기호 없이 이어지는 부제",
      ["Moonlit Inn 2 Snow Night @a", "Moonlit Inn 3 Full Moon @a"],
      "certain",
    ],
    [
      "Phase 번호와 번호 없는 첫 권, 완결편",
      [
        "Moonlit Inn no Guest @a",
        "Moonlit Inn no Guest Phase. 02 @a",
        "Moonlit Inn no Guest Phase. 03 @a",
        "Moonlit Inn no Guest Final Phase @a",
      ],
      "certain",
    ],
    [
      "소수 번호 뒤에 이어지는 부제",
      ["Moonlit Inn 2 @a", "Moonlit Inn 2.5 Snow Night @a", "Moonlit Inn 3 @a"],
      "certain",
    ],
    ["둘 다 작가 없음", ["달빛 여관 1", "달빛 여관 2"], "likely"],
    ["한쪽만 작가 없음", ["달빛 여관 1 @a", "달빛 여관 2"], "likely"],
    [
      "부제 연작",
      [
        "Moonlit Inn no Guest wa Utau @a",
        "Moonlit Inn no Guest wa Nemuru @a",
        "Moonlit Inn no Guest wa Odoru @a",
      ],
      "loose",
    ],
    [
      "구분 기호가 있는 부제 연작",
      ["Moonlit Inn no Yoru ~sunset~ @a", "Moonlit Inn no Yoru ~seaside~ @a"],
      "loose",
    ],
  ])("%s", (_label, lines, grade) => {
    const result = group(lines);
    expect(result).toHaveLength(1);
    expect(result[0].titles).toHaveLength(lines.length);
    expect(result[0].grade).toBe(grade);
  });
});

describe("groupSeries — 시리즈가 아닌 묶음", () => {
  it.each<[string, string[]]>([
    ["중복본뿐", ["별의 편지 @a", "별의 편지 (decensored) @a"]],
    ["같은 권의 중복본뿐", ["달빛 여관 2 @a", "달빛 여관 2 (decensored) @a"]],
    [
      "번역만 다른 같은 책",
      ["Star Letter | 별의 편지 @a", "Star Letter | 별에게 온 편지 @a"],
    ],
    [
      "로마자 표기만 다른 같은 책",
      [
        "Moonlit Inn no Guest ~Chōchō~ @a",
        "Moonlit Inn no Guest ~Chouchou~ @a",
      ],
    ],
    ["작가가 다름", ["달빛 여관 1 @a", "달빛 여관 2 @b"]],
    ["첫 단어만 같음", ["JC Snow Night @a", "JC Full Moon Party @a"]],
    ["겹치는 앞부분이 짧음", ["Imouto wa Idol @a", "Imouto wa Maid @a"]],
    ["고유 명칭 숫자", ["U149 Night Shift @a", "U149 Beach Day @a"]],
    ["작가 없이 앞부분만 같음", ["달빛 여관 1", "달빛 여관의 손님 2"]],
    ["작가 없이 짧은 이름", ["Yue", "Yue 2"]],
    [
      "작가 없는 책과 맞는 작가가 여럿",
      ["달빛 여관 1 @a", "달빛 여관 1 @b", "달빛 여관 2"],
    ],
    [
      "작가 없는 부제 연작",
      ["Moonlit Inn no Guest A", "Moonlit Inn no Guest B"],
    ],
  ])("%s", (_label, lines) => {
    expect(group(lines)).toEqual([]);
  });

  it("서로 다른 권이 최소 책 수에 못 미치면 중복본이 많아도 묶지 않는다", () => {
    const lines = [
      "달빛 여관 1 @a",
      "달빛 여관 1 (decensored) @a",
      "달빛 여관 2 @a",
    ];
    expect(group(lines, { minBooks: 3 })).toEqual([]);
    expect(group(lines, { minBooks: 2 })).toHaveLength(1);
  });
});

describe("groupSeries — 범위", () => {
  const lines = [
    "달빛 여관 1 @a",
    "달빛 여관 2 @a",
    "별의 편지 1",
    "별의 편지 2",
    "Forest Cafe no Guest wa Utau @b",
    "Forest Cafe no Guest wa Nemuru @b",
  ];

  it.each<[GroupingOptions["range"], string[]]>([
    ["strict", ["certain"]],
    ["normal", ["certain", "likely"]],
    ["wide", ["certain", "likely", "loose"]],
  ])("%s", (range, grades) => {
    expect(group(lines, { range }).map((series) => series.grade)).toEqual(
      grades,
    );
  });
});

describe("groupSeries — 번호로 묶인 시리즈에 남은 책 넣기", () => {
  const numbered = ["Moonlit Inn 2 @a", "Moonlit Inn 3 @a"];

  it("작품명 뒤에 부제만 붙은 책을 번호 뒤, 완결편 앞에 넣고 느슨으로 낮춘다", () => {
    expect(
      group(["Moonlit Inn Snow Guest @a", "Moonlit Inn Final @a", ...numbered]),
    ).toEqual([
      {
        name: "Moonlit Inn",
        grade: "loose",
        titles: [
          "Moonlit Inn 2",
          "Moonlit Inn 3",
          "Moonlit Inn Snow Guest",
          "Moonlit Inn Final",
        ],
      },
    ]);
  });

  it("부제까지 같은 권끼리 묶인 시리즈에 부제 없는 첫 권과 다른 부제를 넣는다", () => {
    const result = group([
      "Moonlit Inn no Guest Beach Day @a",
      "Moonlit Inn no Guest Snow Hen 2 @a",
      "Moonlit Inn no Guest Snow Hen 1 @a",
      "Moonlit Inn no Guest @a",
    ]);
    expect(result.map(({ titles }) => titles)).toEqual([
      [
        "Moonlit Inn no Guest",
        "Moonlit Inn no Guest Snow Hen 1",
        "Moonlit Inn no Guest Snow Hen 2",
        "Moonlit Inn no Guest Beach Day",
      ],
    ]);
  });

  it("앞부분만 겹치는 다른 작품은 끌어들이지 않는다", () => {
    const lines = [
      "Moonlit Inn no Guest wa Utau 1 @a",
      "Moonlit Inn no Guest wa Utau 2 @a",
      "Moonlit Inn no Guest wa Nemuru @a",
    ];
    expect(group(lines)[0]).toMatchObject({
      grade: "certain",
      titles: [
        "Moonlit Inn no Guest wa Utau 1",
        "Moonlit Inn no Guest wa Utau 2",
      ],
    });
  });

  it("작가가 다르거나 범위가 좁으면 넣지 않는다", () => {
    expect(
      group([...numbered, "Moonlit Inn Snow Guest @b"])[0].titles,
    ).toHaveLength(2);
    expect(
      group([...numbered, "Moonlit Inn Snow Guest @a"], { range: "normal" })[0],
    ).toMatchObject({ grade: "certain", titles: { length: 2 } });
  });
});

describe("groupSeries — 순서", () => {
  it("합본의 작품명에 부제만 붙은 책은 합본 뒤에 둔다", () => {
    expect(
      group([
        "Moonlit Inn no Guest Beach Day @a",
        "Moonlit Inn no Guest 1+2 @a",
      ])[0].titles,
    ).toEqual(["Moonlit Inn no Guest 1+2", "Moonlit Inn no Guest Beach Day"]);
  });

  it("속편은 번호 없는 책 뒤에 둔다", () => {
    expect(
      group([
        "Moonlit Inn no Guest Zoku @a",
        "Moonlit Inn no Guest Beach Day @a",
      ])[0].titles,
    ).toEqual(["Moonlit Inn no Guest Beach Day", "Moonlit Inn no Guest Zoku"]);
  });

  it("부제 연작도 권을 먼저 본다", () => {
    expect(
      group([
        "Moonlit Inn no Guest Aki 2 @a",
        "Moonlit Inn no Guest Fuyu Kanketsuhen @a",
        "Moonlit Inn no Guest Haru @a",
      ])[0].titles,
    ).toEqual([
      "Moonlit Inn no Guest Haru",
      "Moonlit Inn no Guest Aki 2",
      "Moonlit Inn no Guest Fuyu Kanketsuhen",
    ]);
  });

  it("합본은 시작 권 뒤, 외전과 총집편은 맨 뒤에 둔다", () => {
    const expected = [
      "달빛 여관",
      "달빛 여관 1.5",
      "달빛 여관 2",
      "달빛 여관 2 (decensored)",
      "달빛 여관 2~4",
      "달빛 여관 3",
      "달빛 여관 외전",
      "달빛 여관 총집편",
    ];
    const shuffled = [5, 7, 3, 0, 6, 4, 2, 1].map((i) => `${expected[i]} @a`);
    expect(group(shuffled)[0].titles).toEqual(expected);
  });

  it("10권은 2권 뒤에 온다", () => {
    expect(group(["달빛 여관 10 @a", "달빛 여관 2 @a"])[0].titles).toEqual([
      "달빛 여관 2",
      "달빛 여관 10",
    ]);
  });

  it("전·중·후편 순서", () => {
    expect(
      group(["달빛 여관 후편 @a", "달빛 여관 전편 @a", "달빛 여관 중편 @a"])[0]
        .titles,
    ).toEqual(["달빛 여관 전편", "달빛 여관 중편", "달빛 여관 후편"]);
  });
});

describe("groupSeries — 이름", () => {
  const lines = ["Moonlit Inn 01 @a", "Moonlit Inn 02 | 달빛 여관 02 @a"];

  it("권 표기를 뗀 원래 제목을 쓴다", () => {
    expect(group(lines)[0].name).toBe("Moonlit Inn");
  });

  it("한글 우선이면 한 권에만 있는 한글 제목이라도 쓴다", () => {
    expect(group(lines, { preferKorean: true })[0].name).toBe("달빛 여관");
  });

  it("한글 우선이어도 한글 제목이 없으면 원래 제목을 쓴다", () => {
    expect(
      group(["Moonlit Inn 1 @a", "Moonlit Inn 2 @a"], { preferKorean: true })[0]
        .name,
    ).toBe("Moonlit Inn");
  });

  it("부제 연작은 공통 앞부분을 쓴다", () => {
    expect(
      group([
        "Moonlit Inn no Yoru ~sunset~ @a",
        "Moonlit Inn no Yoru ~seaside~ @a",
      ])[0].name,
    ).toBe("Moonlit Inn no Yoru");
  });
});

it("한 책은 한 시리즈에만 들어간다", () => {
  const result = group([
    "달빛 여관 1 @a,b",
    "달빛 여관 2 @a,b",
    "달빛 여관 3 @b",
    "Forest Cafe no Guest wa Utau @a,b",
    "Forest Cafe no Guest wa Nemuru @a,b",
  ]);
  const titles = result.flatMap((series) => series.titles);
  expect(new Set(titles).size).toBe(titles.length);
  expect(result).toHaveLength(2);
});
