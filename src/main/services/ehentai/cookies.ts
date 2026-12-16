/**
 * 사용자가 붙여 넣은 e-hentai 로그인 쿠키 문자열을 읽는다.
 *
 * 브라우저 콘솔에서 document.cookie를 통째로 복사해 오는 경우가 많아서,
 * 순서·공백·다른 쿠키가 섞여 있어도 필요한 두 개만 골라낸다.
 */

export interface EhCookies {
  memberId: string;
  passHash: string;
}

/** 두 쿠키는 원래 .e-hentai.org에서 발급되고, EX는 같은 값을 .exhentai.org로 받는다 */
export const EH_COOKIE_DOMAINS = [".exhentai.org", ".e-hentai.org"] as const;

export type ParseEhCookieResult =
  { ok: true; cookies: EhCookies } | { ok: false; reason: string };

export const parseEhCookie = (input: string): ParseEhCookieResult => {
  const values = new Map<string, string>();
  for (const pair of input.split(";")) {
    const trimmed = pair.trim();
    const equalIndex = trimmed.indexOf("=");
    if (equalIndex <= 0) continue;
    values.set(
      trimmed.slice(0, equalIndex).trim(),
      trimmed.slice(equalIndex + 1).trim(),
    );
  }

  const memberId = values.get("ipb_member_id");
  const passHash = values.get("ipb_pass_hash");
  if (!memberId || !passHash) {
    return {
      ok: false,
      reason: "ipb_member_id와 ipb_pass_hash가 모두 필요합니다.",
    };
  }
  if (!/^\d+$/.test(memberId)) {
    return { ok: false, reason: "ipb_member_id는 숫자여야 합니다." };
  }

  return { ok: true, cookies: { memberId, passHash } };
};
