import { isAbsolute, resolve } from "path";
import { describe, expect, it } from "vitest";
import { readServerEnv } from "../../../../src/main/web/serverEnv.js";

const PASSWORD = "longenough";

describe("서버 환경변수", () => {
  it("비밀번호가 없으면 띄우지 않는다", () => {
    expect(readServerEnv({})).toEqual({
      ok: false,
      message: "DM_PASSWORD 환경변수로 접속 비밀번호를 정해야 합니다.",
    });
    expect(readServerEnv({ DM_PASSWORD: "" }).ok).toBe(false);
  });

  it("8자 미만 비밀번호는 거부한다", () => {
    expect(readServerEnv({ DM_PASSWORD: "1234567" })).toEqual({
      ok: false,
      message: "DM_PASSWORD는 8자 이상이어야 합니다.",
    });
    expect(readServerEnv({ DM_PASSWORD: "12345678" }).ok).toBe(true);
  });

  it("비밀번호의 내용은 판단하지 않고 그대로 쓴다", () => {
    const result = readServerEnv({ DM_PASSWORD: "  한글 비밀번호!  " });

    expect(result.ok && result.value.password).toBe("  한글 비밀번호!  ");
  });

  it("기본값: 포트 47900, 모든 주소, ./data", () => {
    const result = readServerEnv({ DM_PASSWORD: PASSWORD });

    expect(result).toEqual({
      ok: true,
      value: {
        password: PASSWORD,
        port: 47900,
        host: "0.0.0.0",
        dataDir: resolve("./data"),
      },
    });
  });

  it("데이터 폴더는 절대 경로로 바꾼다", () => {
    const result = readServerEnv({
      DM_PASSWORD: PASSWORD,
      DM_DATA_DIR: "relative/data",
    });

    expect(result.ok && isAbsolute(result.value.dataDir)).toBe(true);
    expect(result.ok && result.value.dataDir).toBe(resolve("relative/data"));
  });

  it("포트와 주소를 받는다", () => {
    const result = readServerEnv({
      DM_PASSWORD: PASSWORD,
      DM_PORT: " 8080 ",
      DM_HOST: "127.0.0.1",
    });

    expect(result.ok && result.value.port).toBe(8080);
    expect(result.ok && result.value.host).toBe("127.0.0.1");
  });

  it.each(["47900abc", "0", "70000", "1.5", "-1", "abc", "1e3"])(
    "포트 %j는 거부한다",
    (port) => {
      expect(readServerEnv({ DM_PASSWORD: PASSWORD, DM_PORT: port })).toEqual({
        ok: false,
        message: "DM_PORT는 1~65535 사이의 숫자여야 합니다.",
      });
    },
  );
});
