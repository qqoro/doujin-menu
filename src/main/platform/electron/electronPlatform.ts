import { app, BrowserWindow, ipcMain, shell } from "electron";
import log from "electron-log";
import Store from "electron-store";
import { existsSync } from "fs";
import { resolve } from "path";
import type {
  InvokeListener,
  KeyValueStore,
  Platform,
  StoreShape,
  PlatformIpc,
} from "../types.js";

const dbDirectory = resolve(import.meta.dirname, "..", "..", "db");

const findMigrationsDirectory = (): string => {
  if (process.env.NODE_ENV === "development") {
    return resolve(dbDirectory, "migrations");
  }
  const candidates = [
    resolve(process.resourcesPath, "migrations"),
    resolve(dbDirectory, "migrations"),
    resolve(app.getAppPath(), "main", "migrations"),
  ];
  return candidates.find((path) => existsSync(path)) || candidates[0];
};

const RESTART_QUIT_DELAY_MS = 100;

type ElectronListener = Parameters<typeof ipcMain.handle>[1];

const ipc: PlatformIpc = {
  handle: (channel, listener: InvokeListener) =>
    ipcMain.handle(channel, listener as ElectronListener),
  on: (channel, listener: InvokeListener) => {
    ipcMain.on(channel, listener as Parameters<typeof ipcMain.on>[1]);
  },
};

function createStore<T extends StoreShape>(options: {
  name?: string;
  defaults: T;
}): KeyValueStore<T> {
  const store = new Store<T>(options);
  return {
    get store() {
      return store.store;
    },
    get path() {
      return store.path;
    },
    get: ((key: keyof T, fallback?: unknown) =>
      (store.get as (key: keyof T, fallback?: unknown) => unknown)(
        key,
        fallback,
      )) as KeyValueStore<T>["get"],
    set: (key, value) => store.set(key as string, value),
    delete: (key) => store.delete(key as string),
    onDidChange: (key, callback) =>
      store.onDidChange(
        key as never,
        callback as (next?: unknown, previous?: unknown) => void,
      ),
  };
}

export function createElectronPlatform(): Platform {
  return {
    kind: "electron",
    paths: {
      get userData() {
        return app.getPath("userData");
      },
      get temp() {
        return app.getPath("temp");
      },
      get logs() {
        return app.getPath("logs");
      },
      get logFile() {
        return log.transports.file.getFile().path;
      },
      get migrations() {
        return findMigrationsDirectory();
      },
    },
    app: {
      get version() {
        return app.getVersion();
      },
      // ready 이전에는 정확하지 않으므로 읽을 때마다 묻는다
      get locale() {
        return app.getLocale();
      },
      get isPackaged() {
        return app.isPackaged;
      },
    },
    ipc,
    log,
    createStore,
    windows: () =>
      BrowserWindow.getAllWindows().map((window) => window.webContents),
    trashItem: (path) => shell.trashItem(path),
    restart: () => {
      app.relaunch();
      // 다시 시작을 부른 채널의 응답이 렌더러에 닿을 시간을 준다
      setTimeout(() => app.quit(), RESTART_QUIT_DELAY_MS);
    },
  };
}
