import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDb,
  seedBook,
  truncateAll,
} from "../../../src/main/db/test-utils";
import {
  isPathTooLong,
  isPathUnder,
  toNativePath,
  whereUnderPath,
} from "../../../src/main/utils/libraryPath";

describe("리눅스 경로", () => {
  const under = (target: string, root: string) =>
    isPathUnder(target, root, "linux");

  it("자기 자신과 하위 경로만 해당한다", () => {
    expect(under("/library/comics", "/library/comics")).toBe(true);
    expect(under("/library/comics/a.cbz", "/library/comics")).toBe(true);
    expect(under("/library/comics2/a.cbz", "/library/comics")).toBe(false);
    expect(under("/library", "/library/comics")).toBe(false);
  });

  it("대소문자가 다르면 다른 폴더다", () => {
    expect(under("/library/Comics/a.cbz", "/library/comics")).toBe(false);
  });

  it("끝의 /는 무시한다", () => {
    expect(under("/library/comics/a", "/library/comics/")).toBe(true);
    expect(under("/library/comics/", "/library/comics")).toBe(true);
  });

  it("역슬래시는 구분자가 아니다", () => {
    expect(under("/library/a\\b/c.cbz", "/library/a")).toBe(false);
    expect(under("/library/a\\b/c.cbz", "/library/a\\b")).toBe(true);
  });

  it("빈 값과 루트는 아무것도 품지 않는다", () => {
    expect(under("/library/a", "")).toBe(false);
    expect(under("/library/a", "/")).toBe(false);
  });

  it("한글과 공백이 든 경로를 그대로 비교한다", () => {
    expect(under("/library/만화 모음/1권.cbz", "/library/만화 모음")).toBe(
      true,
    );
    expect(under("/library/만화 모음2/1권.cbz", "/library/만화 모음")).toBe(
      false,
    );
  });
});

describe("같은 입력에 대한 윈도우 규칙", () => {
  it("윈도우에서는 대소문자와 구분자를 가리지 않는다", () => {
    expect(isPathUnder("d:/comics/a", "D:\\Comics", "win32")).toBe(true);
    expect(isPathUnder("D:\\Comics2\\a", "D:\\Comics", "win32")).toBe(false);
  });
});

describe("isPathTooLong", () => {
  it("260자 제한은 윈도우에만 적용한다", () => {
    const long = "가".repeat(260);

    expect(isPathTooLong(long, "win32")).toBe(true);
    expect(isPathTooLong(long.slice(1), "win32")).toBe(false);
    expect(isPathTooLong(long, "linux")).toBe(false);
  });
});

describe("toNativePath", () => {
  it("리눅스에서는 그대로 둔다", () => {
    expect(toNativePath("/library/한글 폴더/a b.cbz", "linux")).toBe(
      "/library/한글 폴더/a b.cbz",
    );
    expect(toNativePath("/library/a\\b.cbz", "linux")).toBe(
      "/library/a\\b.cbz",
    );
  });

  it("윈도우에서는 역슬래시로 바꾼다", () => {
    expect(toNativePath("D:/Comics/a.cbz", "win32")).toBe("D:\\Comics\\a.cbz");
  });
});

describe("whereUnderPath (리눅스, 실제 SQLite)", () => {
  let db: Knex;

  beforeAll(async () => {
    db = await createTestDb();
    await truncateAll(db);
    for (const path of [
      "/library/comics/a.cbz",
      "/library/comics/sub/b",
      "/library/Comics/c.cbz",
      "/library/comics2/d.cbz",
      "/library/comics_x/e.cbz",
      "/library/comics",
    ]) {
      await seedBook(db, { path, title: path });
    }
  });

  afterAll(async () => {
    await db.destroy();
  });

  const pathsUnder = async (root: string) =>
    (
      (await db("Book")
        .where(whereUnderPath("path", root, "linux"))
        .pluck("path")) as string[]
    ).sort();

  it("경계와 대소문자를 지킨다", async () => {
    expect(await pathsUnder("/library/comics")).toEqual([
      "/library/comics",
      "/library/comics/a.cbz",
      "/library/comics/sub/b",
    ]);
  });

  it("끝의 /가 있어도 같다", async () => {
    expect(await pathsUnder("/library/comics/")).toEqual(
      await pathsUnder("/library/comics"),
    );
  });

  it("대문자 폴더는 따로 고른다", async () => {
    expect(await pathsUnder("/library/Comics")).toEqual([
      "/library/Comics/c.cbz",
    ]);
  });

  it("_와 %를 와일드카드로 읽지 않는다", async () => {
    expect(await pathsUnder("/library/comics_")).toEqual([]);
    expect(await pathsUnder("/library/comics%")).toEqual([]);
  });

  it("루트와 빈 값은 아무 행도 고르지 않는다", async () => {
    expect(await pathsUnder("/")).toEqual([]);
    expect(await pathsUnder("")).toEqual([]);
  });
});
