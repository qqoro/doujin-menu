import crypto from "crypto";
import type { DeviceRegistry } from "./deviceRegistry.js";
import { FAILURE_WINDOW_MS, MAX_FAILURES } from "./pairing.js";
import type { PairFailure, WebAuth } from "./server.js";

const MAX_INPUT_LENGTH = 1024;

const digest = (value: string) =>
  crypto.createHash("sha256").update(value, "utf8").digest();

/**
 * 서버를 띄울 때 정한 비밀번호로 기기를 들인다.
 *
 * 서버에는 연결 코드를 보여 줄 PC 화면이 없다. 인터넷에 열려 있을 수 있으므로
 * 잘못된 시도는 기기 구분 없이 전체로 제한한다(프록시 뒤에서는 IP를 믿을 수 없다).
 */
export function createPasswordAuth(deps: {
  password: string;
  registry: DeviceRegistry;
  now?: () => number;
}): WebAuth {
  const now = deps.now ?? Date.now;
  const expected = digest(deps.password);
  let failures: number[] = [];

  // 해시끼리 비교해서 입력 길이로 걸리는 시간이 갈리지 않게 한다
  const matches = (input: unknown): boolean =>
    typeof input === "string" &&
    input.length <= MAX_INPUT_LENGTH &&
    crypto.timingSafeEqual(digest(input), expected);

  return {
    mode: "password",
    verify: (token) => deps.registry.verify(token)?.id ?? null,
    pair: (secret, info) => {
      const t = now();
      failures = failures.filter((at) => t - at < FAILURE_WINDOW_MS);
      if (failures.length >= MAX_FAILURES) {
        return { ok: false, reason: "rate-limited" };
      }
      if (!matches(secret)) {
        failures.push(t);
        return { ok: false, reason: "invalid" };
      }
      return { ok: true, token: deps.registry.add(info).token };
    },
    describeFailure: (reason: PairFailure) =>
      reason === "rate-limited"
        ? "시도가 너무 많습니다. 1분 뒤에 다시 입력하세요."
        : "비밀번호가 맞지 않습니다.",
  };
}
