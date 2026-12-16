import type { Knex } from "knex";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { fakeSource } from "./exFakes.js";

vi.mock("electron", () => ({
  app: { getPath: () => "/mock/userData", getAppPath: () => "" },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock("../../../../src/main/handlers/configHandler.js", () => ({
  store: { get: vi.fn(() => []) },
}));

const mockFetchTagIds = vi.fn();
vi.mock(
  "../../../../src/main/services/hitomi/tags.js",
  async (importOriginal) => ({
    ...((await importOriginal()) as Record<string, unknown>),
    fetchTagIds: (...args: unknown[]) => mockFetchTagIds(...args),
  }),
);

vi.mock("../../../../src/main/utils/broadcast.js", () => ({
  broadcast: vi.fn(),
  sendTo: vi.fn(),
  broadcastWeb: vi.fn(),
}));

const dbRef: { current: Knex | null } = { current: null };
vi.mock("../../../../src/main/db/index.js", () => ({
  get default() {
    return dbRef.current!;
  },
}));

const { createTestDb, truncateAll } =
  await import("../../../../src/main/db/test-utils.js");
const {
  runCycle,
  getStatus,
  getFeedSlice,
  getSubscriptionErrors,
  markAllSeen,
  setExSubscriptionSource,
  setToastTarget,
  __resetSubscriptionState,
} =
  await import("../../../../src/main/services/subscription/subscriptionPoller.js");

let db: Knex;

const addSubscription = async (
  query: string,
  overrides: Record<string, unknown> = {},
): Promise<number> => {
  const [id] = await db("Subscription").insert({
    query,
    normalized_query: query,
    enabled: true,
    ...overrides,
  });
  return id;
};

const stubTags = (byName: Record<string, number[]>) => {
  mockFetchTagIds.mockImplementation((tag: { name: string }) =>
    Promise.resolve(byName[tag.name] ?? []),
  );
};

const lastSeenOf = async (id: number) =>
  (await db("Subscription").where("id", id).first()).last_seen_id;

beforeAll(async () => {
  db = await createTestDb();
  dbRef.current = db;
});

beforeEach(async () => {
  await truncateAll(db);
  vi.clearAllMocks();
  __resetSubscriptionState();
  setToastTarget({ id: 1 } as never);
});

afterAll(async () => {
  await db.destroy();
});

describe("runCycle — EX 결과", () => {
  it("EX 전용 작품을 히토미 결과와 id 내림차순으로 합치고 중복을 없앤다", async () => {
    await addSubscription("artist:foo", { last_seen_id: 0 });
    stubTags({ foo: [100, 90, 80] });
    setExSubscriptionSource(fakeSource([105, 100, 95, 90]));

    await runCycle();

    expect(getFeedSlice(0, 10).ids).toEqual([105, 100, 95, 90, 80]);
    expect(getStatus().newCount).toBe(5);
  });

  it("기준선이 없으면 EX까지 합친 최대 id로 잡고 신작 0건으로 친다", async () => {
    const id = await addSubscription("artist:foo");
    stubTags({ foo: [100, 90] });
    const source = fakeSource([120, 110, 100]);
    setExSubscriptionSource(source);

    await runCycle();

    expect(await lastSeenOf(id)).toBe(120);
    expect(getStatus().newCount).toBe(0);
    expect(source.searchPage).toHaveBeenCalledTimes(1);
  });

  it("워터마크를 함께 쓴다 — EX 신작도 워터마크를 넘을 때만 센다", async () => {
    const id = await addSubscription("artist:foo", { last_seen_id: 100 });
    stubTags({ foo: [100, 90] });
    setExSubscriptionSource(fakeSource([110, 105, 95]));

    await runCycle();
    expect(getStatus().newCount).toBe(2);

    await markAllSeen();
    expect(await lastSeenOf(id)).toBe(110);
  });

  it("다음 사이클에 EX 검색에서 밀려나도 세션 동안 피드에 남는다", async () => {
    await addSubscription("artist:foo", { last_seen_id: 0 });
    stubTags({ foo: [] });
    const source = fakeSource([50]);
    setExSubscriptionSource(source);
    await runCycle();

    source.isAvailable.mockReturnValue(false);
    await runCycle();

    expect(getFeedSlice(0, 10).ids).toEqual([50]);
  });

  it("EX에만 있던 작품이 히토미에 올라오면 한 번만 나온다", async () => {
    await addSubscription("artist:foo", { last_seen_id: 0 });
    stubTags({ foo: [10] });
    setExSubscriptionSource(fakeSource([20, 10]));
    await runCycle();

    stubTags({ foo: [20, 10] });
    await runCycle();

    expect(getFeedSlice(0, 10).ids).toEqual([20, 10]);
    expect(getStatus().feedTotal).toBe(2);
  });

  it("EX가 실패해도 히토미 결과는 살리고 오류만 남긴다", async () => {
    const id = await addSubscription("artist:foo", { last_seen_id: 0 });
    await addSubscription("artist:bar", { last_seen_id: 0 });
    stubTags({ foo: [10], bar: [20] });
    const source = fakeSource([30]);
    source.searchPage.mockRejectedValueOnce(new Error("연결 실패"));
    setExSubscriptionSource(source);

    await runCycle();

    expect(getSubscriptionErrors()).toEqual({ [id]: "ExHentai: 연결 실패" });
    // 다음 구독은 EX도 정상으로 돈다
    expect(getFeedSlice(0, 10).ids).toEqual([30, 20, 10]);
  });

  it("EX를 쓸 수 없으면(쿠키 없음·쉬는 중) 검색하지 않는다", async () => {
    await addSubscription("artist:foo", { last_seen_id: 0 });
    stubTags({ foo: [10] });
    const source = fakeSource([30]);
    source.isAvailable.mockReturnValue(false);
    setExSubscriptionSource(source);

    await runCycle();

    expect(source.searchPage).not.toHaveBeenCalled();
    expect(getFeedSlice(0, 10).ids).toEqual([10]);
  });

  it("검색어가 바뀐 구독은 예전 검색어로 모은 EX 작품을 버린다", async () => {
    const id = await addSubscription("artist:foo", { last_seen_id: 0 });
    stubTags({ foo: [10], bar: [11] });
    const source = fakeSource([30]);
    setExSubscriptionSource(source);
    await runCycle();

    await db("Subscription").where("id", id).update({ query: "artist:bar" });
    source.isAvailable.mockReturnValue(false);
    await runCycle();

    expect(getFeedSlice(0, 10).ids).toEqual([11]);
  });
});
