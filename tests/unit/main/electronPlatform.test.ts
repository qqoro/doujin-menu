import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPath: vi.fn((name: string) => `C:\\fake\\${name}`),
  relaunch: vi.fn(),
  quit: vi.fn(),
  handle: vi.fn(),
  on: vi.fn(),
  trashItem: vi.fn(async () => {}),
  windows: [] as { webContents: { send: () => void } }[],
  storeOptions: [] as unknown[],
  storeOnDidChange: vi.fn(() => () => {}),
}));

vi.mock("electron", () => ({
  app: {
    getPath: mocks.getPath,
    getVersion: () => "9.9.9",
    getLocale: () => "ko",
    getAppPath: () => "C:\\app",
    isPackaged: true,
    relaunch: mocks.relaunch,
    quit: mocks.quit,
  },
  BrowserWindow: { getAllWindows: () => mocks.windows },
  ipcMain: { handle: mocks.handle, on: mocks.on },
  shell: { trashItem: mocks.trashItem },
}));

vi.mock("electron-log", () => ({ default: { info: vi.fn() } }));

vi.mock("electron-store", () => ({
  default: class {
    store = { a: 1 };
    path = "C:\\fake\\store.json";
    constructor(options: unknown) {
      mocks.storeOptions.push(options);
    }
    get = (key: string, fallback?: unknown) => (key === "a" ? 1 : fallback);
    set = vi.fn();
    delete = vi.fn();
    onDidChange = mocks.storeOnDidChange;
  },
}));

const { createElectronPlatform } =
  await import("../../../src/main/platform/electron/electronPlatform.js");

describe("Electron 플랫폼", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.windows = [];
    mocks.storeOptions.length = 0;
  });

  it("경로와 앱 정보를 app에서 읽는다", () => {
    const platform = createElectronPlatform();
    expect(platform.kind).toBe("electron");
    expect(platform.paths.userData).toBe("C:\\fake\\userData");
    expect(platform.paths.temp).toBe("C:\\fake\\temp");
    expect(platform.paths.logs).toBe("C:\\fake\\logs");
    expect(platform.app.version).toBe("9.9.9");
    expect(platform.app.locale).toBe("ko");
    expect(platform.app.isPackaged).toBe(true);
  });

  it("windows()는 열린 창마다 webContents를 돌려준다", () => {
    const a = { webContents: { send: vi.fn() } };
    const b = { webContents: { send: vi.fn() } };
    mocks.windows = [a, b];
    expect(createElectronPlatform().windows()).toEqual([
      a.webContents,
      b.webContents,
    ]);
  });

  it("ipc는 ipcMain에 등록한다", () => {
    const listener = () => 1;
    const platform = createElectronPlatform();
    platform.ipc.handle("x", listener);
    platform.ipc.on("y", listener);
    expect(mocks.handle).toHaveBeenCalledWith("x", listener);
    expect(mocks.on).toHaveBeenCalledWith("y", listener);
  });

  it("restart()는 바로 relaunch하고 응답이 나갈 시간을 준 뒤 quit한다", () => {
    vi.useFakeTimers();
    try {
      createElectronPlatform().restart();
      expect(mocks.relaunch).toHaveBeenCalledTimes(1);
      expect(mocks.quit).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(mocks.quit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("trashItem은 shell.trashItem으로 넘긴다", async () => {
    await createElectronPlatform().trashItem("D:\\a.cbz");
    expect(mocks.trashItem).toHaveBeenCalledWith("D:\\a.cbz");
  });

  it("createStore는 name과 defaults를 electron-store에 넘긴다", () => {
    const store = createElectronPlatform().createStore({
      name: "mobile-devices",
      defaults: { a: 0 },
    });
    expect(mocks.storeOptions).toEqual([
      { name: "mobile-devices", defaults: { a: 0 } },
    ]);
    expect(store.get("a")).toBe(1);
    expect(store.store).toEqual({ a: 1 });
    expect(store.path).toBe("C:\\fake\\store.json");
  });

  it("name이 없으면 electron-store의 기본 파일을 쓴다", () => {
    createElectronPlatform().createStore({ defaults: { a: 0 } });
    expect(mocks.storeOptions).toEqual([{ defaults: { a: 0 } }]);
  });
});
