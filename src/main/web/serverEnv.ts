import { resolve } from "path";

export interface ServerEnv {
  password: string;
  dataDir: string;
  port: number;
  host: string;
}

export const DEFAULT_SERVER_PORT = 47900;
export const MIN_PASSWORD_LENGTH = 8;

/**
 * 서버 실행에 필요한 환경변수를 읽는다.
 * 서버는 인터넷에 바로 열릴 수 있으므로 비밀번호 없이는 띄우지 않는다.
 */
export function readServerEnv(
  env: NodeJS.ProcessEnv,
): { ok: true; value: ServerEnv } | { ok: false; message: string } {
  const password = env.DM_PASSWORD ?? "";
  if (!password) {
    return {
      ok: false,
      message: "DM_PASSWORD 환경변수로 접속 비밀번호를 정해야 합니다.",
    };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      message: `DM_PASSWORD는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`,
    };
  }

  const rawPort = env.DM_PORT?.trim();
  const port = rawPort ? Number(rawPort) : DEFAULT_SERVER_PORT;
  if (
    (rawPort && !/^\d+$/.test(rawPort)) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    return {
      ok: false,
      message: "DM_PORT는 1~65535 사이의 숫자여야 합니다.",
    };
  }

  return {
    ok: true,
    value: {
      password,
      dataDir: resolve(env.DM_DATA_DIR?.trim() || "./data"),
      port,
      host: env.DM_HOST?.trim() || "0.0.0.0",
    },
  };
}
