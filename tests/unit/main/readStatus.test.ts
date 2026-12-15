import type { Knex } from "knex";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestDb,
  seedBook,
  truncateAll,
} from "../../../src/main/db/test-utils.js";
import { countByReadStatus } from "../../../src/main/services/readStatus.js";

let db: Knex;

beforeAll(async () => {
  db = await createTestDb();
});

beforeEach(async () => {
  await truncateAll(db);
});

afterAll(async () => {
  await db.destroy();
});

describe("countByReadStatus", () => {
  it("한 권은 한 구간에만 들어가고 합은 전체 권수와 같다", async () => {
    // 1페이지짜리를 다 읽은 책 — 완독이면서 '1페이지만 본 책'이기도 하다
    await seedBook(db, { path: "/a", current_page: 1, page_count: 1 });
    // 쪽수를 모르는 책을 읽는 중
    await seedBook(db, { path: "/b", current_page: 5, page_count: null });
    await seedBook(db, { path: "/c", current_page: 20, page_count: 20 });
    await seedBook(db, { path: "/d", current_page: 3, page_count: 20 });
    await seedBook(db, { path: "/e", current_page: null, page_count: 20 });

    const counts = await countByReadStatus(db);

    expect(counts).toEqual({ completed: 2, reading: 2, unread: 1 });
  });

  it("책이 없으면 모두 0이다", async () => {
    expect(await countByReadStatus(db)).toEqual({
      completed: 0,
      reading: 0,
      unread: 0,
    });
  });
});
