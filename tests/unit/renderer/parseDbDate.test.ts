import { describe, expect, it } from "vitest";
import { parseDbDate } from "../../../src/renderer/lib/formatDate";

describe("parseDbDate", () => {
  it("SQLite CURRENT_TIMESTAMP 형식은 UTC로 읽는다", () => {
    expect(parseDbDate("2026-12-03 01:00:00")?.toISOString()).toBe(
      "2026-12-03T01:00:00.000Z",
    );
  });

  it("ISO 문자열은 그대로 읽는다", () => {
    expect(parseDbDate("2026-12-03T01:00:00.000Z")?.toISOString()).toBe(
      "2026-12-03T01:00:00.000Z",
    );
  });

  it("값이 없거나 날짜가 아니면 null", () => {
    expect(parseDbDate(null)).toBeNull();
    expect(parseDbDate("")).toBeNull();
    expect(parseDbDate("날짜 아님")).toBeNull();
  });
});
