import { existsSync, readFileSync } from "fs";
import fs from "fs/promises";
import { dirname, join, resolve } from "path";
import { registerInvokeHandler } from "../../web/ipcRegistry.js";
import type { Platform } from "../types.js";
import { createFileLogger } from "./fileLogger.js";
import { createJsonStore } from "./jsonStore.js";

const RESTART_EXIT_DELAY_MS = 100;

/** 위로 올라가며 처음 만나는 package.json의 버전 */
const readPackageVersion = (): string => {
  let directory = import.meta.dirname;
  for (;;) {
    const candidate = join(directory, "package.json");
    if (existsSync(candidate)) {
      try {
        const version = (
          JSON.parse(readFileSync(candidate, "utf8")) as { version?: unknown }
        ).version;
        if (typeof version === "string") return version;
      } catch {
        // 읽히지 않으면 더 위를 본다
      }
    }
    const parent = dirname(directory);
    if (parent === directory) return "0.0.0";
    directory = parent;
  }
};

/** Electron 없이 도는 서버용 구현. 모든 데이터는 dataDir 아래에 둔다 */
export function createNodePlatform(options: { dataDir: string }): Platform {
  const dataDir = resolve(options.dataDir);
  const logs = join(dataDir, "logs");
  const logFile = join(logs, "main.log");
  const version = readPackageVersion();

  return {
    kind: "node",
    paths: {
      userData: dataDir,
      temp: join(dataDir, "temp"),
      logs,
      logFile,
      migrations: resolve(import.meta.dirname, "..", "..", "db", "migrations"),
    },
    app: {
      version,
      locale: Intl.DateTimeFormat().resolvedOptions().locale,
      isPackaged: process.env.NODE_ENV !== "development",
    },
    ipc: {
      handle: (channel, listener) =>
        registerInvokeHandler(
          channel,
          listener as Parameters<typeof registerInvokeHandler>[1],
        ),
      // 웹 클라이언트는 send를 서버로 보내지 않는다
      on: () => {},
    },
    log: createFileLogger(logFile),
    createStore: ({ name, defaults }) =>
      createJsonStore({
        filePath: join(dataDir, `${name ?? "config"}.json`),
        defaults,
      }),
    windows: () => [],
    trashItem: (target) => fs.rm(target, { recursive: true, force: true }),
    // 다시 띄우는 것은 컨테이너의 재시작 정책이 한다
    restart: () => {
      setTimeout(() => process.exit(0), RESTART_EXIT_DELAY_MS);
    },
  };
}
