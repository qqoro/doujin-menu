import { appendFileSync, mkdirSync, renameSync, statSync } from "fs";
import { dirname, join } from "path";
import { inspect } from "util";
import type { Logger } from "../types.js";

const MAX_LOG_BYTES = 5 * 1024 * 1024;

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

const timestamp = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
  `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.` +
  pad(date.getMilliseconds(), 3);

const render = (value: unknown) =>
  typeof value === "string"
    ? value
    : value instanceof Error
      ? (value.stack ?? value.message)
      : inspect(value, { depth: 4, breakLength: Infinity });

/**
 * 표준 출력과 파일 양쪽에 쓴다. 줄 모양은 PC 앱의 main.log와 같아서
 * 디버그 자료를 같은 방식으로 읽을 수 있다.
 */
export function createFileLogger(logFile: string): Logger {
  let ready = false;

  const rotateIfLarge = () => {
    try {
      if (statSync(logFile).size < MAX_LOG_BYTES) return;
      renameSync(logFile, join(dirname(logFile), "main.old.log"));
    } catch {
      // 파일이 아직 없다
    }
  };

  const write = (level: string, args: unknown[]) => {
    const line = `[${timestamp(new Date())}] [${level}]${" ".repeat(Math.max(1, 6 - level.length))}${args.map(render).join(" ")}\n`;
    (level === "error" || level === "warn"
      ? process.stderr
      : process.stdout
    ).write(line);
    try {
      if (!ready) {
        mkdirSync(dirname(logFile), { recursive: true });
        ready = true;
      }
      rotateIfLarge();
      appendFileSync(logFile, line);
    } catch {
      // 파일에 못 써도 서버는 계속 돈다. 표준 출력에는 이미 나갔다
    }
  };

  return {
    debug: (...args) => write("debug", args),
    info: (...args) => write("info", args),
    log: (...args) => write("info", args),
    warn: (...args) => write("warn", args),
    error: (...args) => write("error", args),
  };
}
