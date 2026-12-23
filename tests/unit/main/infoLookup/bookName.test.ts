import { describe, expect, it } from "vitest";
import { parseBookName } from "../../../../src/main/services/infoLookup/bookName.js";

describe("책 이름에서 작가와 제목 읽기", () => {
  it("작가-제목은 첫 하이픈에서 나눈다", () => {
    expect(parseBookName("Foo Bar-Natsu no Hon -Zenpen-")).toEqual({
      creators: ["foo_bar"],
      titles: ["Natsu no Hon -Zenpen-"],
    });
  });

  it("영문과 한글 제목은 세로선이나 공백 두 칸에서 갈라 둘 다 남긴다", () => {
    expect(parseBookName("foo-Natsu no Hon｜여름의 책").titles).toEqual([
      "Natsu no Hon",
      "여름의 책",
    ]);
    expect(parseBookName("foo-Natsu no Hon  여름의 책").titles).toEqual([
      "Natsu no Hon",
      "여름의 책",
    ]);
  });

  it("[작가] 제목 (ID)는 대괄호를 작가로, 끝의 ID는 버린다", () => {
    expect(parseBookName("[Foo Bar] Natsu no Hon (123456)")).toEqual({
      creators: ["foo_bar"],
      titles: ["Natsu no Hon"],
    });
  });

  it("앞의 (행사)는 건너뛴다", () => {
    expect(parseBookName("(C99) [Foo] Natsu no Hon").creators).toEqual(["foo"]);
  });

  it("[그룹 (작가)]는 작가를 먼저 시도한다", () => {
    expect(parseBookName("[Circle Name (Foo)] Natsu no Hon").creators).toEqual([
      "foo",
      "circle_name",
    ]);
  });

  it("쉼표로 묶인 작가는 따로 나눈다", () => {
    expect(parseBookName("Foo Bar, Baz-Natsu no Hon").creators).toEqual([
      "foo_bar",
      "baz",
    ]);
  });

  it("작가를 읽을 수 없으면 제목만 돌려준다", () => {
    expect(parseBookName("Natsu no Hon")).toEqual({
      creators: [],
      titles: ["Natsu no Hon"],
    });
  });
});
