import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Knex } from "knex";
import {
  createTestDb,
  linkBookArtist,
  seedArtist,
  seedBook,
  truncateAll,
} from "../../../src/main/db/test-utils.js";
import {
  assignNewBooks,
  rebuildAutoSeries,
} from "../../../src/main/services/seriesAssignment/assignment.js";

const options = { range: "wide", minBooks: 2, preferKorean: false } as const;

let db: Knex;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await db.destroy();
});

beforeEach(async () => {
  await truncateAll(db);
});

const addBook = async (
  title: string,
  { artist = "작가 A", ...overrides }: Record<string, unknown> = {},
) => {
  const book = await seedBook(db, { title, ...overrides });
  if (artist) {
    const { id } = await seedArtist(db, artist as string);
    await linkBookArtist(db, book.id, id);
  }
  return book.id;
};

const addSeries = async (
  name: string,
  titles: string[],
  flags = { is_auto_generated: true, is_manually_edited: false },
) => {
  const [id] = await db("SeriesCollection").insert({ name, ...flags });
  for (const [index, title] of titles.entries()) {
    await addBook(title, {
      series_collection_id: id,
      series_order_index: index + 1,
    });
  }
  return id;
};
const MANUAL = { is_auto_generated: false, is_manually_edited: true };

/** 시리즈 이름 → 순서대로 놓인 책 제목 */
const allSeries = async () => {
  const result: Record<string, string[]> = {};
  for (const { id, name } of await db("SeriesCollection").orderBy("id")) {
    result[name] = await db("Book")
      .where("series_collection_id", id)
      .orderBy("series_order_index")
      .pluck("title");
  }
  return result;
};

describe("rebuildAutoSeries", () => {
  it("묶은 시리즈를 등급과 함께 저장한다", async () => {
    await addBook("달빛 여관 2");
    await addBook("달빛 여관 1");
    await addBook("별의 편지");

    expect(await rebuildAutoSeries(db, options)).toEqual({
      created: 1,
      updated: 0,
      removed: 0,
    });
    expect(await allSeries()).toEqual({
      "달빛 여관": ["달빛 여관 1", "달빛 여관 2"],
    });
    expect(await db("SeriesCollection").first()).toMatchObject({
      is_auto_generated: 1,
      is_manually_edited: 0,
      match_grade: "certain",
    });
  });

  it("예전 자동 시리즈는 버리고 새로 묶는다", async () => {
    await addSeries("잘못 묶인 시리즈", [
      "별의 편지",
      "별의 편지 (decensored)",
    ]);
    await addSeries("달빛 여관 0", ["달빛 여관 01", "달빛 여관 02"]);

    await rebuildAutoSeries(db, options);

    expect(await allSeries()).toEqual({
      "달빛 여관": ["달빛 여관 01", "달빛 여관 02"],
    });
  });

  it("수동 시리즈는 책이 한 권이거나 없어도 그대로 둔다", async () => {
    await addSeries("빈 시리즈", [], MANUAL);
    await addSeries("한 권짜리", ["별의 편지 1"], MANUAL);
    await addSeries("고친 시리즈", ["숲속 카페"], {
      is_auto_generated: true,
      is_manually_edited: true,
    });
    await addBook("별의 편지 2");

    await rebuildAutoSeries(db, options);

    expect(await allSeries()).toEqual({
      "빈 시리즈": [],
      "한 권짜리": ["별의 편지 1"],
      "고친 시리즈": ["숲속 카페"],
    });
  });

  it("쉼표가 든 작가 이름을 둘로 나누지 않는다", async () => {
    await addBook("달빛 여관 1", { artist: "kim, lee" });
    await addBook("달빛 여관 2", { artist: "kim" });

    await rebuildAutoSeries(db, options);

    expect(await allSeries()).toEqual({});
  });

  describe("이미 있는 자동 시리즈", () => {
    const OLD = "2020-01-01 00:00:00";
    const seriesRows = () =>
      db("SeriesCollection")
        .select("id", "name", "match_grade", "created_at", "updated_at")
        .orderBy("id");
    /** 묶은 뒤 시각을 과거로 돌려, 다음에 다시 쓰인 행을 알아볼 수 있게 한다 */
    const rebuildLongAgo = async () => {
      await rebuildAutoSeries(db, options);
      await db("SeriesCollection").update({ created_at: OLD, updated_at: OLD });
    };

    it("달라진 것이 없으면 아무것도 쓰지 않는다", async () => {
      await addBook("달빛 여관 1");
      await addBook("달빛 여관 2");
      await rebuildLongAgo();
      const before = await seriesRows();

      const writes: string[] = [];
      const record = ({ sql }: { sql: string }) => {
        if (/^(insert|update|delete)/i.test(sql)) writes.push(sql);
      };
      db.on("query", record);
      const result = await rebuildAutoSeries(db, options);
      db.removeListener("query", record);

      expect(result).toEqual({ created: 0, updated: 0, removed: 0 });
      expect(writes).toEqual([]);
      expect(await seriesRows()).toEqual(before);
    });

    it("새 권이 들어온 시리즈만 고치고 id와 생성일은 지킨다", async () => {
      await addBook("달빛 여관 1");
      await addBook("달빛 여관 3");
      await addBook("별의 편지 1");
      await addBook("별의 편지 2");
      await rebuildLongAgo();
      const [inn, letter] = await seriesRows();
      await addBook("달빛 여관 2");

      expect(await rebuildAutoSeries(db, options)).toEqual({
        created: 0,
        updated: 1,
        removed: 0,
      });

      const after = await seriesRows();
      expect(after).toEqual([
        { ...inn, updated_at: expect.not.stringMatching(OLD) },
        letter,
      ]);
      expect((await allSeries())["달빛 여관"]).toEqual([
        "달빛 여관 1",
        "달빛 여관 2",
        "달빛 여관 3",
      ]);
    });

    it("이름과 등급만 달라져도 같은 시리즈를 고쳐 쓴다", async () => {
      const id = await addSeries("예전 이름", ["달빛 여관 1", "달빛 여관 2"]);

      expect(await rebuildAutoSeries(db, options)).toEqual({
        created: 0,
        updated: 1,
        removed: 0,
      });
      expect(await seriesRows()).toMatchObject([
        { id, name: "달빛 여관", match_grade: "certain" },
      ]);
    });

    it("더는 묶이지 않는 시리즈는 지우고 책을 풀어 준다", async () => {
      await addSeries("잘못 묶인 시리즈", ["별의 편지", "숲속 카페"]);

      expect(await rebuildAutoSeries(db, options)).toEqual({
        created: 0,
        updated: 0,
        removed: 1,
      });
      expect(await allSeries()).toEqual({});
      expect(
        await db("Book").whereNotNull("series_order_index").pluck("title"),
      ).toEqual([]);
    });

    it("시리즈가 둘로 갈라지면 책이 더 많이 남은 쪽이 id를 잇는다", async () => {
      const id = await addSeries("섞인 시리즈", [
        "달빛 여관 1",
        "달빛 여관 2",
        "별의 편지 1",
        "별의 편지 2",
        "별의 편지 3",
      ]);

      expect(await rebuildAutoSeries(db, options)).toEqual({
        created: 1,
        updated: 1,
        removed: 0,
      });
      expect(await db("SeriesCollection").where({ id }).first()).toMatchObject({
        name: "별의 편지",
      });
      expect(await allSeries()).toEqual({
        "별의 편지": ["별의 편지 1", "별의 편지 2", "별의 편지 3"],
        "달빛 여관": ["달빛 여관 1", "달빛 여관 2"],
      });
    });

    it("두 시리즈가 합쳐지면 책이 더 많던 쪽이 남는다", async () => {
      await addSeries("앞부분", ["달빛 여관 1", "달빛 여관 2"]);
      const id = await addSeries("뒷부분", [
        "달빛 여관 3",
        "달빛 여관 4",
        "달빛 여관 5",
      ]);

      expect(await rebuildAutoSeries(db, options)).toEqual({
        created: 0,
        updated: 1,
        removed: 1,
      });
      expect(await seriesRows()).toMatchObject([{ id, name: "달빛 여관" }]);
      expect((await allSeries())["달빛 여관"]).toHaveLength(5);
    });
  });
});

describe("assignNewBooks", () => {
  it("새 권을 권수에 맞는 자리에 넣는다", async () => {
    await addSeries("달빛 여관", ["달빛 여관 1", "달빛 여관 3"]);
    const id = await addBook("달빛 여관 2");

    expect(await assignNewBooks(db, [id], options)).toEqual({
      created: 0,
      updated: 1,
      removed: 0,
    });
    expect(await allSeries()).toEqual({
      "달빛 여관": ["달빛 여관 1", "달빛 여관 2", "달빛 여관 3"],
    });
  });

  it("수동 시리즈에도 넣고, 사용자가 정한 순서와 이름은 지킨다", async () => {
    await addSeries("내 여관", ["달빛 여관 2", "달빛 여관 1"], MANUAL);
    const id = await addBook("달빛 여관 3");

    await assignNewBooks(db, [id], options);

    expect(await allSeries()).toEqual({
      "내 여관": ["달빛 여관 2", "달빛 여관 3", "달빛 여관 1"],
    });
  });

  it("전부터 미할당이던 책은 기존 시리즈에 끌어들이지 않는다", async () => {
    await addSeries("달빛 여관", ["달빛 여관 1", "달빛 여관 2"], MANUAL);
    await addBook("달빛 여관 3");
    const id = await addBook("달빛 여관 4");

    await assignNewBooks(db, [id], options);

    expect(await allSeries()).toEqual({
      "달빛 여관": ["달빛 여관 1", "달빛 여관 2", "달빛 여관 4"],
    });
  });

  it("맞는 시리즈가 없으면 전부터 있던 책과 함께 새로 만든다", async () => {
    await addBook("달빛 여관 1");
    const id = await addBook("달빛 여관 2");

    expect(await assignNewBooks(db, [id], options)).toEqual({
      created: 1,
      updated: 0,
      removed: 0,
    });
    expect(await allSeries()).toEqual({
      "달빛 여관": ["달빛 여관 1", "달빛 여관 2"],
    });
  });

  it("여러 권이 한꺼번에 들어와도 시리즈 하나로 묶는다", async () => {
    const ids = [
      await addBook("달빛 여관 3"),
      await addBook("달빛 여관 1"),
      await addBook("달빛 여관 2"),
    ];

    await assignNewBooks(db, ids, options);

    expect(await allSeries()).toEqual({
      "달빛 여관": ["달빛 여관 1", "달빛 여관 2", "달빛 여관 3"],
    });
  });

  it("새 책과 상관없는 묶음은 건드리지 않는다", async () => {
    await addBook("별의 편지 1");
    await addBook("별의 편지 2");
    const id = await addBook("달빛 여관");

    expect(await assignNewBooks(db, [id], options)).toEqual({
      created: 0,
      updated: 0,
      removed: 0,
    });
    expect(await allSeries()).toEqual({});
  });

  it("이미 시리즈에 든 책은 옮기지 않는다", async () => {
    await addSeries("달빛 여관", ["달빛 여관 1", "달빛 여관 2"]);
    const other = await addSeries("따로 모은 책", [], MANUAL);
    const id = await addBook("달빛 여관 3", {
      series_collection_id: other,
      series_order_index: 1,
    });

    await assignNewBooks(db, [id], options);

    expect((await allSeries())["따로 모은 책"]).toEqual(["달빛 여관 3"]);
  });
});
