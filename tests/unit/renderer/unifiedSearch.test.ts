import { describe, expect, it } from "vitest";
import type { GalleryDto } from "../../../src/types/ipc";
import {
  ehLimitsText,
  ehOriginalsPauseText,
  ehWaitText,
  flattenPages,
  formatUnifiedTotal,
  isSeekDate,
  parseSources,
  sourcesLabel,
  toggleSource,
  toQueueRequest,
} from "../../../src/renderer/lib/unifiedSearch";

describe("다운로더 소스", () => {
  it("설정값이 없거나 둘 다 꺼져 있으면 hitomi만 켠 기본값", () => {
    expect(parseSources(undefined)).toEqual({ hitomi: true, ex: false });
    expect(parseSources({ hitomi: false, ex: false })).toEqual({
      hitomi: true,
      ex: false,
    });
    expect(parseSources({ hitomi: false, ex: true })).toEqual({
      hitomi: false,
      ex: true,
    });
  });

  it("마지막 하나는 끌 수 없다", () => {
    const onlyHitomi = { hitomi: true, ex: false };
    expect(toggleSource(onlyHitomi, "hitomi")).toBe(onlyHitomi);
    expect(toggleSource(onlyHitomi, "ex")).toEqual({ hitomi: true, ex: true });
    expect(toggleSource({ hitomi: true, ex: true }, "hitomi")).toEqual({
      hitomi: false,
      ex: true,
    });
  });

  it("하나만 켜면 그 이름을, 둘 다 켜면 전체 소스로 적는다", () => {
    expect(sourcesLabel({ hitomi: true, ex: true })).toBe("전체 소스");
    expect(sourcesLabel({ hitomi: true, ex: false })).toBe("hitomi");
    expect(sourcesLabel({ hitomi: false, ex: true })).toBe("ExHentai");
  });
});

const gallery = (id: number, extra: Partial<GalleryDto> = {}): GalleryDto => ({
  id,
  title: { display: `작품 ${id}` },
  type: "doujinshi",
  languageName: null,
  artists: ["artist a", "artist b"],
  groups: [],
  series: [],
  characters: [],
  tags: [],
  pageCount: 10,
  releaseDate: new Date(0),
  thumbnailUrl: `https://example.test/${id}.webp`,
  translations: [],
  relatedIds: [],
  ...extra,
});

describe("formatUnifiedTotal", () => {
  it("정확한 건수도 어림값으로 보여 준다", () => {
    expect(formatUnifiedTotal("Found 110,794 results.")).toBe("약 110,794건");
  });

  it("하한만 있는 건수는 'N건 이상'으로 보여 준다", () => {
    expect(formatUnifiedTotal("Found 1,000+ results.")).toBe("1,000건 이상");
  });

  it("about이 붙은 문구를 읽는다", () => {
    expect(formatUnifiedTotal("Found about 55,000 results.")).toBe(
      "약 55,000건",
    );
  });

  it("뒤에 제외 안내가 이어져도 숫자만 읽는다", () => {
    expect(
      formatUnifiedTotal(
        "Found 1 result. Excluded 2 galleries from this page.",
      ),
    ).toBe("약 1건");
  });

  it("문구가 없거나 모르는 형식이면 null", () => {
    expect(formatUnifiedTotal(null)).toBeNull();
    expect(formatUnifiedTotal("No hits found")).toBeNull();
  });
});

describe("flattenPages", () => {
  it("페이지 순서를 지키고 경계에서 겹친 작품은 앞의 것만 남긴다", () => {
    const result = flattenPages([
      { items: [gallery(9), gallery(8)] },
      { items: [gallery(8, { title: { display: "중복" } }), gallery(7)] },
    ]);
    expect(result.map((g) => g.id)).toEqual([9, 8, 7]);
    expect(result[1].title.display).toBe("작품 8");
  });
});

describe("isSeekDate", () => {
  it("YYYY-MM-DD만 받는다", () => {
    expect(isSeekDate("2025-01-01")).toBe(true);
    expect(isSeekDate("")).toBe(false);
    expect(isSeekDate("2025-1-1")).toBe(false);
  });
});

describe("toQueueRequest", () => {
  it("출처 표시가 없으면 지금까지처럼 hitomi 요청이다", () => {
    expect(toQueueRequest(gallery(1), "D:/dl")).toEqual({
      galleryId: 1,
      galleryTitle: "작품 1",
      galleryArtist: "artist a",
      thumbnailUrl: "https://example.test/1.webp",
      downloadPath: "D:/dl",
    });
  });

  it("hitomi에 있는 작품은 토큰이 있어도 hitomi에서 받는다", () => {
    const request = toQueueRequest(
      gallery(2, { source: "hitomi", ehToken: "0123456789" }),
      "D:/dl",
    );
    expect(request.source).toBeUndefined();
    expect(request.sourceKey).toBeUndefined();
  });

  it("EX에만 있는 작품은 EX 소스와 gid/token 키로 보낸다", () => {
    const request = toQueueRequest(
      gallery(3, { source: "ehentai", ehToken: "abcdef0123" }),
      "D:/dl",
    );
    expect(request).toMatchObject({
      source: "ehentai",
      galleryId: 3,
      sourceKey: "3/abcdef0123",
    });
  });
});

describe("ehWaitText", () => {
  const until = new Date(2026, 11, 16, 9, 5).getTime();

  it("쉬는 중이 아니면 null", () => {
    expect(ehWaitText({ until: null, reason: null })).toBeNull();
  });

  it("이미지 제한과 IP 차단을 구분하고 재시도 시각을 HH:mm로 적는다", () => {
    expect(ehWaitText({ until, reason: "limit" })).toBe(
      "ExHentai 이미지 제한으로 대기 중 · 09:05에 다시 시도",
    );
    expect(ehWaitText({ until, reason: "banned" })).toBe(
      "ExHentai IP 차단으로 대기 중 · 09:05에 다시 시도",
    );
  });
});

describe("ehOriginalsPauseText", () => {
  const now = new Date(2026, 11, 16, 9, 5).getTime();

  it("쉬지 않거나 이미 지났으면 null", () => {
    expect(ehOriginalsPauseText({ until: null }, now)).toBeNull();
    expect(ehOriginalsPauseText({ until: now - 1 }, now)).toBeNull();
  });

  it("끝나는 날이 오늘인지 내일인지 붙인다", () => {
    expect(
      ehOriginalsPauseText(
        { until: new Date(2026, 11, 16, 23, 0).getTime() },
        now,
      ),
    ).toBe("GP 차감이 감지되어 오늘 23:00까지 리샘플링으로 받습니다.");
    expect(
      ehOriginalsPauseText({ until: now + 24 * 60 * 60 * 1000 }, now),
    ).toBe("GP 차감이 감지되어 내일 09:05까지 리샘플링으로 받습니다.");
  });
});

describe("ehLimitsText", () => {
  const base = {
    basis: "ip" as const,
    restricted: false,
    used: null,
    max: null,
    resetCost: 20000,
    gpText: null,
  };

  it("제한이 없으면 그렇게 적는다", () => {
    expect(ehLimitsText(base)).toBe("지금은 제한 없음 (IP 기준)");
  });

  it("한도 기준을 모르면 기준 표시를 뺀다", () => {
    expect(ehLimitsText({ ...base, basis: null })).toBe("지금은 제한 없음");
  });

  it("숫자가 있으면 사용량/한도, GP가 있으면 뒤에 붙인다", () => {
    expect(
      ehLimitsText({
        ...base,
        basis: "account",
        restricted: true,
        used: 1200,
        max: 5000,
        gpText: "2 kGP",
      }),
    ).toBe("1,200/5,000 (계정 기준) · 2 kGP");
  });
});
