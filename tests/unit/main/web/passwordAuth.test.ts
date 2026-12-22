import { describe, expect, it } from "vitest";
import {
  createDeviceRegistry,
  type StoredMobileDevice,
} from "../../../../src/main/web/deviceRegistry.js";
import { createPasswordAuth } from "../../../../src/main/web/passwordAuth.js";

const PASSWORD = "correct horse 비밀번호!";
const info = { userAgent: "UA", route: "lan" as const };

const make = (password = PASSWORD) => {
  let t = 0;
  let saved: StoredMobileDevice[] = [];
  const registry = createDeviceRegistry({
    load: () => saved,
    save: (devices) => {
      saved = devices;
    },
  });
  const auth = createPasswordAuth({ password, registry, now: () => t });
  return {
    auth,
    registry,
    saved: () => saved,
    tick: (ms: number) => {
      t += ms;
    },
  };
};

describe("비밀번호 인증", () => {
  it("맞는 비밀번호는 기기 토큰을 주고 verify가 그 토큰을 받는다", () => {
    const { auth, registry } = make();

    const result = auth.pair(PASSWORD, info);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(auth.verify(result.token)).toBe(registry.list()[0].id);
    }
  });

  it("토큰은 해시로만 저장된다", () => {
    const { auth, saved } = make();

    const result = auth.pair(PASSWORD, info);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(JSON.stringify(saved())).not.toContain(result.token);
      expect(JSON.stringify(saved())).not.toContain(PASSWORD);
    }
  });

  it.each([
    "",
    "wrong",
    "correct horse 비밀번호",
    "correct horse 비밀번호! ",
    "CORRECT HORSE 비밀번호!",
  ])("틀린 값 %j는 invalid이고 기기가 생기지 않는다", (input) => {
    const { auth, registry } = make();

    expect(auth.pair(input, info)).toEqual({ ok: false, reason: "invalid" });
    expect(registry.list()).toEqual([]);
  });

  it("문자열이 아니거나 너무 긴 값은 던지지 않고 invalid", () => {
    const { auth } = make();
    const invalid = { ok: false, reason: "invalid" };

    expect(auth.pair(123456 as unknown as string, info)).toEqual(invalid);
    expect(auth.pair(null as unknown as string, info)).toEqual(invalid);
    expect(auth.pair({} as unknown as string, info)).toEqual(invalid);
    expect(auth.pair("a".repeat(1025), info)).toEqual(invalid);
  });

  it("아주 긴 비밀번호도 그대로 맞춘다", () => {
    const long = "가".repeat(500);
    const { auth } = make(long);

    expect(auth.pair(long, info).ok).toBe(true);
    expect(auth.pair(long.slice(1), info).ok).toBe(false);
  });

  it("1분에 다섯 번 틀리면 맞는 비밀번호도 막고, 1분 뒤에 풀린다", () => {
    const { auth, tick } = make();
    for (let i = 0; i < 5; i++) auth.pair("wrong", info);

    expect(auth.pair(PASSWORD, info)).toEqual({
      ok: false,
      reason: "rate-limited",
    });

    tick(60_000);

    expect(auth.pair(PASSWORD, info).ok).toBe(true);
  });

  it("막힌 동안의 시도는 실패 횟수를 늘리지 않는다", () => {
    const { auth, tick } = make();
    for (let i = 0; i < 5; i++) auth.pair("wrong", info);
    tick(30_000);
    for (let i = 0; i < 20; i++) auth.pair("wrong", info);
    tick(30_000);

    expect(auth.pair(PASSWORD, info).ok).toBe(true);
  });

  it("해제한 기기의 토큰은 더는 받지 않는다", () => {
    const { auth, registry } = make();
    const result = auth.pair(PASSWORD, info);
    if (!result.ok) throw new Error("로그인 실패");

    registry.remove(registry.list()[0].id);

    expect(auth.verify(result.token)).toBeNull();
  });

  it("mode는 password이고 실패 문구에 PC 화면 이야기가 없다", () => {
    const { auth } = make();

    expect(auth.mode).toBe("password");
    expect(auth.describeFailure!("invalid")).toBe("비밀번호가 맞지 않습니다.");
    expect(auth.describeFailure!("rate-limited")).not.toContain("PC");
  });
});
