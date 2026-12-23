import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkLatestRelease,
  createReleaseChecker,
} from "../../../src/main/services/latestRelease.js";

const release = (tag: string) => ({
  tag_name: tag,
  name: tag,
  html_url: `https://example.com/${tag}`,
  published_at: "2026-12-22T00:00:00Z",
});
const stubFetch = (tag: string, status = 200) => {
  const fn = vi.fn(
    async (_url: string) =>
      new Response(JSON.stringify(release(tag)), { status }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("최신 릴리스 확인", () => {
  it("더 높은 버전이면 버전과 릴리스 주소를 준다", async () => {
    stubFetch("v1.10.0");

    expect(await checkLatestRelease("1.9.0")).toMatchObject({
      success: true,
      githubReleasesUrl: "https://example.com/v1.10.0",
      result: { updateAvailable: true, version: "1.10.0" },
    });
  });

  it.each(["1.10.0", "1.11.0"])("현재가 %s이면 새 버전이 없다", async (v) => {
    stubFetch("v1.10.0");

    expect(await checkLatestRelease(v)).toEqual({
      success: true,
      portable: true,
    });
  });

  it("응답이 실패면 오류를 준다", async () => {
    stubFetch("v1.10.0", 403);

    expect(await checkLatestRelease("1.0.0")).toMatchObject({
      success: false,
      error: "최신 릴리스 정보를 가져오지 못했습니다.",
    });
  });
});

describe("시험판을 쓰는 중일 때", () => {
  const stubList = (tags: string[]) => {
    const fn = vi.fn(
      async (_url: string) => new Response(JSON.stringify(tags.map(release))),
    );
    vi.stubGlobal("fetch", fn);
    return fn;
  };

  it("다음 시험판을 알린다", async () => {
    const fetchFn = stubList(["v1.33.0-beta.2", "v1.33.0-beta.1", "v1.32.0"]);

    expect(await checkLatestRelease("1.33.0-beta.1")).toMatchObject({
      result: { updateAvailable: true, version: "1.33.0-beta.2" },
      githubReleasesUrl: "https://example.com/v1.33.0-beta.2",
    });
    expect(fetchFn.mock.calls[0][0]).not.toContain("/latest");
  });

  it("정식판이 나오면 시험판보다 정식판을 알린다", async () => {
    // 목록 순서는 믿지 않는다. 가장 높은 버전을 고른다
    stubList(["v1.33.0-beta.2", "v1.33.0", "v1.33.0-beta.1"]);

    expect(await checkLatestRelease("1.33.0-beta.1")).toMatchObject({
      result: { version: "1.33.0" },
    });
  });

  it("더 새 릴리스가 없으면 새 버전이 없다", async () => {
    stubList(["v1.33.0-beta.1", "v1.32.0", "버전-아님"]);

    expect(await checkLatestRelease("1.33.0-beta.1")).toEqual({
      success: true,
      portable: true,
    });
  });

  it("정식판 사용자는 시험판이 빠진 최신 릴리스만 본다", async () => {
    const fetchFn = stubFetch("v1.32.0");

    await checkLatestRelease("1.32.0");

    expect(fetchFn.mock.calls[0][0]).toContain("/releases/latest");
  });
});

describe("확인 결과 기억", () => {
  it("겹친 요청은 합치고 10분이 지나야 다시 묻는다", async () => {
    vi.useFakeTimers();
    const fetchFn = stubFetch("v2.0.0");
    const check = createReleaseChecker("1.0.0");

    await Promise.all([check(), check()]);
    await check();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(10 * 60 * 1000);
    await check();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("실패는 기억하지 않는다", async () => {
    const check = createReleaseChecker("1.0.0");
    stubFetch("v2.0.0", 500);
    expect((await check()).success).toBe(false);

    stubFetch("v2.0.0");
    expect((await check()).success).toBe(true);
  });
});
