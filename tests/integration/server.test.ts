import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import http from "http";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// 서버가 이 모듈들을 한 번이라도 부르면 여기서 터진다
vi.mock("electron", () => {
  throw new Error("서버가 electron을 불렀습니다");
});
vi.mock("child_process", () => {
  throw new Error("서버가 child_process를 불렀습니다");
});
vi.mock("node:child_process", () => {
  throw new Error("서버가 child_process를 불렀습니다");
});

// knex의 기본 로더는 .ts 마이그레이션을 읽지 못하므로 다른 DB 테스트처럼 메모리 DB를 쓴다
vi.mock("../../src/main/db/index.js", async () => {
  const { createTestDb } = await import("../../src/main/db/test-utils.js");
  const db = await createTestDb();
  return { default: db, closeDbConnection: () => db.destroy() };
});

const PASSWORD = "integration-password-한글";
const dataDir = mkdtempSync(join(tmpdir(), "dm-server-"));
const rendererDir = join(dataDir, "renderer");
const library = join(dataDir, "library");
mkdirSync(rendererDir);
mkdirSync(library);
writeFileSync(join(rendererDir, "index.html"), "<!doctype html><title>shell");

let port = 0;
let close: () => Promise<void>;
let closeDb: () => Promise<void>;
let cookie = "";

const call = (opts: {
  method?: string;
  path: string;
  host?: string;
  headers?: Record<string, string>;
  body?: unknown;
}) =>
  new Promise<{
    status: number;
    headers: http.IncomingHttpHeaders;
    body: string;
  }>((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method: opts.method ?? "GET",
        path: opts.path,
        headers: {
          host: opts.host ?? `127.0.0.1:${port}`,
          "content-type": "application/json",
          "x-client-id": "it",
          ...opts.headers,
        },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (body += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
        );
      },
    );
    req.on("error", reject);
    req.end(opts.body === undefined ? undefined : JSON.stringify(opts.body));
  });

const invoke = async (channel: string, args: unknown[] = [], auth = cookie) => {
  const res = await call({
    method: "POST",
    path: `/api/invoke/${channel}`,
    headers: auth ? { cookie: auth } : {},
    body: args,
  });
  return { status: res.status, json: JSON.parse(res.body || "{}") };
};

const login = async (password: unknown) => {
  const res = await call({
    method: "POST",
    path: "/api/pair",
    body: { code: password },
  });
  const set = res.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
  return {
    status: res.status,
    json: JSON.parse(res.body || "{}"),
    cookie: set,
  };
};

describe("Electron 없이 뜨는 서버", () => {
  beforeAll(async () => {
    const { installPlatform } =
      await import("../../src/main/platform/index.js");
    const { createNodePlatform } =
      await import("../../src/main/platform/node/nodePlatform.js");
    const quiet = () => {};
    installPlatform({
      ...createNodePlatform({ dataDir }),
      log: { debug: quiet, info: quiet, log: quiet, warn: quiet, error: quiet },
    });

    // server.ts가 등록하는 것과 같은 핸들러 묶음. 네트워크로 나가는 시작 작업은 부르지 않는다
    const handlers = await Promise.all([
      import("../../src/main/handlers/bookHandler.js"),
      import("../../src/main/handlers/configHandler.js"),
      import("../../src/main/handlers/directoryHandler.js"),
      import("../../src/main/handlers/etcHandler.js"),
      import("../../src/main/handlers/feedbackHandler.js"),
      import("../../src/main/handlers/downloaderHandler.js"),
      import("../../src/main/handlers/downloadQueueHandler.js"),
      import("../../src/main/handlers/ehentaiHandler.js"),
      import("../../src/main/handlers/thumbnailHandler.js"),
    ]);
    const rest = await Promise.all([
      import("../../src/main/handlers/bookInfoHandler.js"),
      import("../../src/main/handlers/presetHandler.js"),
      import("../../src/main/handlers/seriesCollectionHandler.js"),
      import("../../src/main/handlers/browseHandler.js"),
      import("../../src/main/handlers/statisticsHandler.js"),
      import("../../src/main/handlers/duplicatesHandler.js"),
      import("../../src/main/handlers/subscriptionHandler.js"),
      import("../../src/main/services/ehentai/subscriptionSource.js"),
      import("../../src/main/utils/tempThumbnails.js"),
    ]);
    rest[0].registerBookInfoHandlers();
    rest[1].registerPresetHandlers();
    rest[2].registerSeriesCollectionHandlers();
    rest[3].registerBrowseHandlers();
    rest[4].registerStatisticsHandlers();
    rest[5].registerDuplicatesHandlers();
    handlers[0].registerBookHandlers();
    handlers[1].registerConfigHandlers();
    handlers[2].registerDirectoryHandlers();
    handlers[3].registerEtcHandlers();
    handlers[4].registerFeedbackHandlers();
    handlers[5].registerDownloaderHandlers();
    handlers[6].registerDownloadQueueHandlers();
    handlers[7].registerEhentaiHandlers();
    handlers[8].registerThumbnailHandlers();

    const controller = await import("../../src/main/web/serverController.js");
    controller.registerServerDeviceHandlers();
    (
      await import("../../src/main/web/serverFolders.js")
    ).registerServerFolderHandlers();
    const server = await controller.startServer({
      password: PASSWORD,
      port: 0,
      host: "127.0.0.1",
      rendererDir,
    });
    port = server.port;
    close = server.close;
    closeDb = (await import("../../src/main/db/index.js")).closeDbConnection;
  }, 60_000);

  afterAll(async () => {
    await close?.();
    await closeDb?.();
  });

  it("GET / 는 로그인 없이 셸을 준다", async () => {
    const res = await call({ path: "/" });

    expect(res.status).toBe(200);
    expect(res.body).toContain("shell");
  });

  it("GET /api/mode는 비밀번호 방식이라고 알려 준다", async () => {
    const res = await call({ path: "/api/mode" });

    expect(JSON.parse(res.body)).toEqual({ auth: "password" });
  });

  it("쿠키 없이는 API와 미디어를 주지 않는다", async () => {
    expect((await invoke("get-config", [], "")).status).toBe(401);
    expect((await call({ path: "/media/page/1/0" })).status).toBe(401);
    expect((await call({ path: "/api/events?clientId=it" })).status).toBe(401);
  });

  it("틀린 비밀번호는 400과 문구를 주고 쿠키를 주지 않는다", async () => {
    const res = await login("wrong-password");

    expect(res.status).toBe(400);
    expect(res.json).toEqual({ error: "비밀번호가 맞지 않습니다." });
    expect(res.cookie).toBe("");
  });

  it("맞는 비밀번호로 로그인하면 설정을 읽을 수 있다", async () => {
    const res = await login(PASSWORD);
    expect(res.status).toBe(200);
    cookie = res.cookie;
    expect(cookie).toMatch(/^dm_device=.+/);

    const config = await invoke("get-config");
    expect(config.status).toBe(200);
    expect(config.json.result).toHaveProperty("libraryFolders");
  });

  it("get-config는 비밀 설정을 가린다", async () => {
    await invoke("set-config", [{ key: "ehentaiCookie", value: "secret" }]);

    const config = await invoke("get-config");

    expect(config.json.result).not.toHaveProperty("ehentaiCookie");
    expect(config.json.result).not.toHaveProperty("appLockPassword");
    expect(
      (await invoke("get-config-value", ["ehentaiCookie"])).json.result,
    ).toBe("");
  });

  it("버전은 package.json의 것이다", async () => {
    const { version } = await import("../../package.json");

    expect((await invoke("get-app-version")).json.result).toBe(version);
  });

  it.each([
    "add-library-folder",
    "select-folder",
    "open-with-external-program",
    "open-book-with-external-viewer",
    "open-book-folder",
    "open-folder-in-explorer",
    "backup-database",
    "restore-database",
    "export-debug-data",
    "download-update",
    "get-mobile-web-status",
  ])("화면이 필요한 채널 %s는 등록돼 있지 않다", async (channel) => {
    expect((await invoke(channel, [{}])).status).toBe(404);
  });

  it("프로그램 경로 설정은 바꿀 수 없다", async () => {
    const res = await invoke("set-config", [
      { key: "externalImageViewerPath", value: "/bin/sh" },
    ]);

    expect(res.status).toBe(403);
    expect(
      (await invoke("get-config")).json.result.externalImageViewerPath,
    ).not.toBe("/bin/sh");
  });

  it("경로를 입력해 라이브러리 폴더를 넣으면 설정에 보인다", async () => {
    const bad = await invoke("add-library-folder-path", ["relative"]);
    expect(bad.json.result).toEqual({
      success: false,
      error: "절대 경로로 입력하세요.",
    });

    const added = await invoke("add-library-folder-path", [library]);
    expect(added.json.result).toMatchObject({
      success: true,
      added: [library],
    });
    expect((await invoke("get-config")).json.result.libraryFolders).toEqual([
      library,
    ]);
  });

  it("서버의 폴더 목록은 로그인해야 볼 수 있다", async () => {
    expect((await invoke("list-server-folders", [dataDir], "")).status).toBe(
      401,
    );

    const listed = await invoke("list-server-folders", [dataDir]);
    expect(listed.json.result).toMatchObject({ success: true, path: dataDir });
    expect(listed.json.result.folders).toContainEqual({
      name: "library",
      path: library,
    });
  });

  it("Host가 무엇이든 받지만 쿠키는 여전히 필요하다", async () => {
    expect((await call({ path: "/", host: "menu.example.org" })).status).toBe(
      200,
    );
    const res = await call({
      method: "POST",
      path: "/api/invoke/get-config",
      host: "menu.example.org",
      body: [],
    });
    expect(res.status).toBe(401);
  });

  it("기기를 해제하면 같은 쿠키가 더는 통하지 않는다", async () => {
    const devices = (await invoke("get-server-devices")).json.result as {
      id: string;
    }[];
    expect(devices).toHaveLength(1);

    const revoked = await invoke("revoke-mobile-device", [devices[0].id]);
    expect(revoked.json.result).toEqual({ success: true });

    expect((await invoke("get-config")).status).toBe(401);
  });
});
