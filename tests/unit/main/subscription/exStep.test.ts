import { describe, expect, it, vi } from "vitest";
import {
  collectExOnly,
  toTagOnlyQuery,
} from "../../../../src/main/services/subscription/exStep.js";
import { exDto, fakeSource, TOKEN } from "./exFakes.js";

const descending = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => from - index);

describe("toTagOnlyQuery", () => {
  it("제목 단어를 버리고 태그만 남긴다", () => {
    expect(toTagOnlyQuery("language:korean foo artist:bar -baz -tag:x")).toBe(
      "language:korean artist:bar -tag:x",
    );
  });
});

describe("collectExOnly", () => {
  it("워터마크 이하가 나온 페이지에서 멈춘다", async () => {
    const source = fakeSource(descending(1000, 100));

    const found = await collectExOnly({
      query: "artist:foo",
      lastSeenId: 960,
      hitomiIds: new Set(),
      blacklist: [],
      source,
    });

    // 1페이지는 1000~976, 2페이지 975~951에 960이 들어 있다
    expect(source.searchPage).toHaveBeenCalledTimes(2);
    expect(found).toHaveLength(50);
  });

  it("구독 하나에 4페이지까지만 본다", async () => {
    const source = fakeSource(descending(1000, 300));

    const found = await collectExOnly({
      query: "artist:foo",
      lastSeenId: 1,
      hitomiIds: new Set(),
      blacklist: [],
      source,
    });

    expect(source.searchPage).toHaveBeenCalledTimes(4);
    expect(found).toHaveLength(100);
    expect(
      source.searchPage.mock.calls.map(([request]) => request.cursor),
    ).toEqual([null, "976", "951", "926"]);
  });

  it("기준선이 없으면 첫 페이지만 본다", async () => {
    const source = fakeSource(descending(1000, 100));

    await collectExOnly({
      query: "artist:foo",
      lastSeenId: null,
      hitomiIds: new Set(),
      blacklist: [],
      source,
    });

    expect(source.searchPage).toHaveBeenCalledTimes(1);
  });

  it("히토미 집합에 있는 gid는 빼고, 이미 받아 둔 정보는 다시 받지 않는다", async () => {
    const source = fakeSource([10, 9, 8, 7], {
      known: vi.fn((gid: number) => (gid === 9 ? exDto(9) : null)),
    });

    const found = await collectExOnly({
      query: "artist:foo",
      lastSeenId: 0,
      hitomiIds: new Set([10, 8]),
      blacklist: [],
      source,
    });

    expect(found.map((dto) => dto.id).sort()).toEqual([7, 9]);
    expect(source.fetchDetails).toHaveBeenCalledWith([
      { gid: 7, token: TOKEN },
    ]);
  });

  it("태그 검색어를 EX 문법으로 바꿔 보내고 제목 단어는 보내지 않는다", async () => {
    const source = fakeSource([5]);

    await collectExOnly({
      query: "artist:foo some_title",
      lastSeenId: 0,
      hitomiIds: new Set(),
      blacklist: [],
      source,
    });

    expect(source.searchPage.mock.calls[0][0].fSearch).toBe('artist:"foo"$');
  });

  it("차단 태그가 붙은 작품은 거른다", async () => {
    const source = fakeSource([2, 1], {
      fetchDetails: vi.fn(async () => [exDto(2, ["bad"]), exDto(1)]),
    });

    const found = await collectExOnly({
      query: "artist:foo",
      lastSeenId: 0,
      hitomiIds: new Set(),
      blacklist: ["tag:bad"],
      source,
    });

    expect(found.map((dto) => dto.id)).toEqual([1]);
  });

  it("EX가 표현할 수 없는 검색어는 요청하지 않는다", async () => {
    const source = fakeSource([1]);

    const found = await collectExOnly({
      query: "type:anime artist:foo",
      lastSeenId: 0,
      hitomiIds: new Set(),
      blacklist: [],
      source,
    });

    expect(found).toEqual([]);
    expect(source.searchPage).not.toHaveBeenCalled();
  });
});
