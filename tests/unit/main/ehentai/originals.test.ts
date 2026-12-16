import { describe, expect, it } from "vitest";
import {
  classifyOriginalRedirect,
  isOriginalFree,
  isPeakHour,
  resolveOriginalsMode,
} from "../../../../src/main/services/ehentai/originals.js";

const DAY = 24 * 60 * 60 * 1000;
const utc = (iso: string) => Date.parse(`${iso}Z`);

describe("isPeakHour", () => {
  it.each([
    // 2026-12-14는 월요일, 2026-12-20은 일요일
    ["2026-12-14T13:59:59", false],
    ["2026-12-14T14:00:00", true],
    ["2026-12-14T19:59:59", true],
    ["2026-12-14T20:00:00", false],
    ["2026-12-19T15:00:00", true],
    ["2026-12-20T04:59:59", false],
    ["2026-12-20T05:00:00", true],
    ["2026-12-20T19:59:59", true],
    ["2026-12-20T20:00:00", false],
  ])("%s → %s", (iso, peak) => {
    expect(isPeakHour(utc(iso))).toBe(peak);
  });
});

describe("isOriginalFree", () => {
  const peak = utc("2026-12-14T15:00:00");
  const offPeak = utc("2026-12-14T03:00:00");

  it("90일 안이면 피크 시간에도 무료", () => {
    expect(isOriginalFree(peak - 89 * DAY, peak)).toBe(true);
  });

  it("90일이 지나면 피크 시간에는 무료가 아니다", () => {
    expect(isOriginalFree(peak - 90 * DAY, peak)).toBe(false);
  });

  it("1년 안이면 피크 밖에서만 무료", () => {
    expect(isOriginalFree(offPeak - 200 * DAY, offPeak)).toBe(true);
    expect(isOriginalFree(peak - 200 * DAY, peak)).toBe(false);
  });

  it("1년이 지나면 언제든 무료가 아니다", () => {
    expect(isOriginalFree(offPeak - 365 * DAY, offPeak)).toBe(false);
  });
});

describe("resolveOriginalsMode", () => {
  const now = utc("2026-12-14T15:00:00");
  const fresh = now - DAY;
  const old = now - 400 * DAY;

  it("free는 무료이고 쉬는 중이 아닐 때만 free로 받는다", () => {
    const base = { configured: "free" as const, now, paused: false };
    expect(resolveOriginalsMode({ ...base, postedMs: fresh })).toBe("free");
    expect(resolveOriginalsMode({ ...base, postedMs: old })).toBe("off");
    expect(
      resolveOriginalsMode({ ...base, postedMs: fresh, paused: true }),
    ).toBe("off");
  });

  it("always와 off는 쉬는 중이나 무료 여부와 상관없다", () => {
    for (const configured of ["always", "off"] as const) {
      expect(
        resolveOriginalsMode({ configured, postedMs: old, now, paused: true }),
      ).toBe(configured);
    }
  });
});

describe("classifyOriginalRedirect", () => {
  it("이미지 서버 주소면 받는다", () => {
    expect(
      classifyOriginalRedirect(
        "https://abc.hath.network:10030/h/x/keystamp=1;fileindex=2;xres=org/001.png",
      ),
    ).toEqual({
      kind: "location",
      url: "https://abc.hath.network:10030/h/x/keystamp=1;fileindex=2;xres=org/001.png",
    });
  });

  it("로그인 화면이나 깨진 주소면 거절로 본다", () => {
    expect(
      classifyOriginalRedirect(
        "https://forums.e-hentai.org/index.php?act=Login",
      ).kind,
    ).toBe("denied");
    expect(classifyOriginalRedirect("/relative").kind).toBe("denied");
  });
});
