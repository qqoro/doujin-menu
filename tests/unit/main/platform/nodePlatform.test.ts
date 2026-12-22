import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { isAbsolute, join, resolve } from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createNodePlatform } from "../../../../src/main/platform/node/nodePlatform.js";
import {
  getInvokeHandler,
  resetIpcRegistryForTest,
} from "../../../../src/main/web/ipcRegistry.js";

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "dm-node-"));
  resetIpcRegistryForTest();
});

describe("Node 플랫폼", () => {
  it("경로는 전부 데이터 폴더 아래다", () => {
    const { paths, kind } = createNodePlatform({ dataDir });

    expect(kind).toBe("node");
    expect(paths.userData).toBe(resolve(dataDir));
    expect(paths.temp).toBe(join(resolve(dataDir), "temp"));
    expect(paths.logs).toBe(join(resolve(dataDir), "logs"));
    expect(paths.logFile).toBe(join(resolve(dataDir), "logs", "main.log"));
  });

  it("상대 경로로 받은 데이터 폴더는 절대 경로가 된다", () => {
    const { paths } = createNodePlatform({ dataDir: "./some-data" });

    expect(isAbsolute(paths.userData)).toBe(true);
    expect(paths.userData).toBe(resolve("./some-data"));
  });

  it("마이그레이션 폴더는 db/migrations다", () => {
    const { paths } = createNodePlatform({ dataDir });

    expect(paths.migrations.replaceAll("\\", "/")).toMatch(
      /src\/main\/db\/migrations$/,
    );
    expect(existsSync(paths.migrations)).toBe(true);
  });

  it("버전은 저장소 package.json의 것이다", () => {
    const expected = (
      JSON.parse(readFileSync("package.json", "utf8")) as { version: string }
    ).version;

    expect(createNodePlatform({ dataDir }).app.version).toBe(expected);
  });

  it("ipc.handle로 등록한 핸들러는 웹 서버가 찾을 수 있다", () => {
    const listener = () => 1;

    createNodePlatform({ dataDir }).ipc.handle("x", listener);

    expect(getInvokeHandler("x")).toBe(listener);
  });

  it("창이 없다", () => {
    expect(createNodePlatform({ dataDir }).windows()).toEqual([]);
  });

  it("createStore는 이름대로 데이터 폴더에 파일을 쓴다", () => {
    const platform = createNodePlatform({ dataDir });

    platform.createStore({ defaults: { a: 1 } }).set("a", 2);
    platform
      .createStore({ name: "mobile-devices", defaults: { devices: [] } })
      .set("devices", []);

    expect(existsSync(join(dataDir, "config.json"))).toBe(true);
    expect(existsSync(join(dataDir, "mobile-devices.json"))).toBe(true);
  });

  it("trashItem은 폴더를 통째로 지우고, 없는 경로에도 던지지 않는다", async () => {
    const target = join(dataDir, "book");
    mkdirSync(join(target, "sub"), { recursive: true });
    writeFileSync(join(target, "sub", "1.jpg"), "x");
    const platform = createNodePlatform({ dataDir });

    await platform.trashItem(target);

    expect(existsSync(target)).toBe(false);
    await expect(platform.trashItem(target)).resolves.toBeUndefined();
  });

  it("로그는 파일에 시각·수준과 함께 남고 오류는 스택까지 쓴다", () => {
    const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { log, paths } = createNodePlatform({ dataDir });

    log.info("[Main] 시작", { port: 1 });
    log.error("실패:", new Error("boom"));
    out.mockRestore();
    err.mockRestore();

    const lines = readFileSync(paths.logFile, "utf8");
    expect(lines).toMatch(
      /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}\] \[info\]\s+\[Main\] 시작 \{ port: 1 \}$/m,
    );
    expect(lines).toMatch(/\[error\]\s+실패: Error: boom\n\s+at /);
  });
});
