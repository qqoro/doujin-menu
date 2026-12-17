import { describe, expect, it } from "vitest";
import { seriesGradeBadge } from "@/lib/seriesGrade";

const series = (overrides = {}) => ({
  is_manually_edited: false,
  match_grade: "certain" as const,
  ...overrides,
});

describe("seriesGradeBadge", () => {
  it.each([
    ["certain", "확실"],
    ["likely", "보통"],
    ["loose", "느슨"],
  ])("%s → %s", (match_grade, label) => {
    expect(seriesGradeBadge(series({ match_grade }))?.label).toBe(label);
  });

  it("손으로 고친 시리즈에는 감지 당시의 등급을 보이지 않는다", () => {
    expect(seriesGradeBadge(series({ is_manually_edited: true }))).toBeNull();
  });

  it("등급이 없으면 배지도 없다", () => {
    expect(seriesGradeBadge(series({ match_grade: null }))).toBeNull();
    expect(seriesGradeBadge(null)).toBeNull();
  });
});
