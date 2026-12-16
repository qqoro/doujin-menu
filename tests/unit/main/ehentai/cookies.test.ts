import { describe, expect, it } from "vitest";
import { parseEhCookie } from "../../../../src/main/services/ehentai/cookies.js";

describe("parseEhCookie", () => {
  it("두 쿠키를 읽는다", () => {
    expect(parseEhCookie("ipb_member_id=123; ipb_pass_hash=abcdef")).toEqual({
      ok: true,
      cookies: { memberId: "123", passHash: "abcdef" },
    });
  });

  it("순서·공백·끝 세미콜론·다른 쿠키가 섞여도 읽는다", () => {
    expect(
      parseEhCookie("  sk=x; ipb_pass_hash=abc ;igneous=zz; ipb_member_id=9 ;"),
    ).toEqual({
      ok: true,
      cookies: { memberId: "9", passHash: "abc" },
    });
  });

  it("하나라도 빠지면 거절한다", () => {
    expect(parseEhCookie("ipb_member_id=1")).toEqual({
      ok: false,
      reason: "ipb_member_id와 ipb_pass_hash가 모두 필요합니다.",
    });
  });

  it("member id가 숫자가 아니면 거절한다", () => {
    expect(parseEhCookie("ipb_member_id=abc; ipb_pass_hash=x").ok).toBe(false);
  });

  it("빈 문자열은 거절한다", () => {
    expect(parseEhCookie("").ok).toBe(false);
  });
});
