import path from "path";
import { ipc, log, platform } from "../platform/index.js";
import {
  createDeviceRegistry,
  type DeviceRegistry,
  type StoredMobileDevice,
} from "./deviceRegistry.js";
import { createPasswordAuth } from "./passwordAuth.js";
import { startWebServer, type WebServerHandle } from "./server.js";
import {
  createBackupDownload,
  createDebugDownload,
  restoreFromUpload,
} from "./serverMaintenance.js";
import { serverWebPolicy } from "./webPolicy.js";

const MEDIA_FOLDERS = [
  "thumbnails",
  "temp_cover",
  "downloader_temp_thumbnails",
];

let registry: DeviceRegistry | null = null;
let handle: WebServerHandle | null = null;

// 기기 목록은 설정과 다른 파일에 둔다. 같은 파일이면 set-config로 토큰 해시를 끼워 넣을 수 있다
const getRegistry = (): DeviceRegistry => {
  if (!registry) {
    const deviceStore = platform().createStore<{
      devices: StoredMobileDevice[];
    }>({ name: "mobile-devices", defaults: { devices: [] } });
    registry = createDeviceRegistry({
      load: () => deviceStore.get("devices"),
      save: (devices) => deviceStore.set("devices", devices),
    });
  }
  return registry;
};

/** 서버에 로그인한 기기 목록과 해제. 서버에서는 로그인한 브라우저가 관리자다 */
export function registerServerDeviceHandlers(): void {
  ipc.handle("get-server-devices", () => getRegistry().list());
  ipc.handle("revoke-mobile-device", (_event, id: string) => {
    if (!getRegistry().remove(id)) {
      return { success: false, error: "이미 해제된 기기입니다." };
    }
    handle?.disconnectDevice(id);
    return { success: true };
  });
}

/** 비밀번호 인증과 서버 정책으로 웹 서버를 띄운다 */
export async function startServer(options: {
  password: string;
  port: number;
  host: string;
  rendererDir: string;
}): Promise<{ port: number; close(): Promise<void> }> {
  const { userData } = platform().paths;
  const started = await startWebServer({
    port: options.port,
    host: options.host,
    renderer: { kind: "static", dir: options.rendererDir },
    mediaRoots: MEDIA_FOLDERS.map((name) => path.join(userData, name)),
    auth: createPasswordAuth({
      password: options.password,
      registry: getRegistry(),
    }),
    policy: serverWebPolicy,
    // 모든 데이터 요청이 기기 쿠키를 요구하고, 그 쿠키는 다른 도메인 이름으로 전송되지 않는다
    checkHost: false,
    trustForwardedProto: true,
    downloads: {
      "debug-data": createDebugDownload,
      backup: createBackupDownload,
    },
    uploads: { restore: restoreFromUpload },
  });
  handle = started;
  log.info(
    `[Server] 서버가 http://${options.host}:${started.port} 에서 대기 중입니다.`,
  );

  return {
    port: started.port,
    close: async () => {
      handle = null;
      await started.close();
    },
  };
}

export function resetServerControllerForTest(): void {
  registry = null;
  handle = null;
}
