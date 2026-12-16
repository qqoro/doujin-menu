import { describe, expect, it } from "vitest";
import { toEhSearch } from "../../../../src/main/services/ehentai/query.js";

describe("toEhSearch", () => {
  it.each([
    ["artist:foo_bar", 'artist:"foo bar"$', 0],
    ["female:sole_female -male:yaoi", 'female:"sole female"$ -male:"yaoi"$', 0],
    ["series:blue_archive", 'parody:"blue archive"$', 0],
    ["character:x group:y", 'character:"x"$ group:"y"$', 0],
    ["tag:full_color", 'other:"full color"$', 0],
    ["language:korean", 'language:"korean"$', 0],
    [
      "language:japanese",
      '-language:"translated"$ -language:"english"$ -language:"chinese"$ -language:"korean"$',
      0,
    ],
    ["-language:japanese", 'language:"translated"$', 0],
    ["id:3276506", "gid:3276506", 0],
    ["hello world", "hello world", 0],
    ["type:doujinshi", "", 1021],
    ["type:manga -type:doujinshi", "", 1019],
    ["-type:artistcg", "", 8],
    ["", "", 0],
    ["  artist:a   tag:b ", 'artist:"a"$ other:"b"$', 0],
  ])("%s", (input, fSearch, fCats) => {
    expect(toEhSearch(input)).toEqual({ ok: true, fSearch, fCats });
  });

  it("EX에 없는 분류는 거절한다", () => {
    expect(toEhSearch("type:anime")).toEqual({
      ok: false,
      reason: "통합 모드에서 지원하지 않는 분류입니다: anime",
    });
  });
});
