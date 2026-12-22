// 다른 모듈이 최상위에서 platform()을 읽으므로 반드시 첫 import여야 한다.
// 환경변수가 잘못됐으면 이 import에서 이유를 출력하고 끝난다
import { serverEnv } from "./platform/node/install.js";
import fs from "fs/promises";
import path from "path";
import { closeDbConnection } from "./db/index.js";
import { registerBookHandlers } from "./handlers/bookHandler.js";
import { registerBookInfoHandlers } from "./handlers/bookInfoHandler.js";
import { registerBrowseHandlers } from "./handlers/browseHandler.js";
import {
  registerConfigHandlers,
  store as configStore,
} from "./handlers/configHandler.js";
import { registerDirectoryHandlers } from "./handlers/directoryHandler.js";
import { registerDownloaderHandlers } from "./handlers/downloaderHandler.js";
import {
  initializeDownloadQueue,
  registerDownloadQueueHandlers,
} from "./handlers/downloadQueueHandler.js";
import { registerDuplicatesHandlers } from "./handlers/duplicatesHandler.js";
import {
  registerEhentaiHandlers,
  restoreEhCookies,
} from "./handlers/ehentaiHandler.js";
import { registerEtcHandlers } from "./handlers/etcHandler.js";
import { registerFeedbackHandlers } from "./handlers/feedbackHandler.js";
import { registerPresetHandlers } from "./handlers/presetHandler.js";
import {
  handleRunSeriesDetection,
  registerSeriesCollectionHandlers,
} from "./handlers/seriesCollectionHandler.js";
import { registerStatisticsHandlers } from "./handlers/statisticsHandler.js";
import {
  registerSubscriptionHandlers,
  startSubscriptionPollingIfEnabled,
} from "./handlers/subscriptionHandler.js";
import { registerThumbnailHandlers } from "./handlers/thumbnailHandler.js";
import { ipc, log, platform } from "./platform/index.js";
import { scanDirectory } from "./services/bookScan/libraryScan.js";
import { removeLegacyEhPartition } from "./services/ehentai/session.js";
import { ehSubscriptionSource } from "./services/ehentai/subscriptionSource.js";
import { createReleaseChecker } from "./services/latestRelease.js";
import { setExSubscriptionSource } from "./services/subscription/subscriptionPoller.js";
import { broadcast } from "./utils/broadcast.js";
import { pruneTempThumbnails } from "./utils/tempThumbnails.js";
import {
  registerServerDeviceHandlers,
  startServer,
} from "./web/serverController.js";
import { registerServerFolderHandlers } from "./web/serverFolders.js";

// 서버는 한 프로세스가 모든 접속과 다운로드를 맡는다. 핸들러 하나의 실수로 전체가 죽지 않게 한다
process.on("unhandledRejection", (reason) =>
  log.error("[Server] 처리되지 않은 거부:", reason),
);
process.on("uncaughtException", (error) =>
  log.error("[Server] 처리되지 않은 예외:", error),
);

const SERIES_DETECTION_DELAY_MS = 3000;
const SUBSCRIPTION_START_DELAY_MS = 10_000;

// 화면이 필요한 핸들러(desktop/, 창 제어, 업데이트)는 등록하지 않는다
registerBookHandlers();
registerBookInfoHandlers();
registerConfigHandlers();
registerDirectoryHandlers();
registerDownloaderHandlers();
registerDownloadQueueHandlers();
registerEtcHandlers();
registerFeedbackHandlers();
registerPresetHandlers();
registerSeriesCollectionHandlers();
registerBrowseHandlers();
registerStatisticsHandlers();
registerDuplicatesHandlers();
registerThumbnailHandlers();
// 구독 토스트를 받을 창이 없다. 신작 알림은 broadcastWeb으로 브라우저에 간다
registerSubscriptionHandlers({ send: () => {} });
registerServerDeviceHandlers();
registerServerFolderHandlers();
// 서버는 스스로 업데이트하지 않고 새 버전이 있는지만 알려 준다
ipc.handle("check-for-updates", createReleaseChecker(platform().app.version));
registerEhentaiHandlers();
setExSubscriptionSource(ehSubscriptionSource);

void removeLegacyEhPartition();
// 큐가 EX 항목을 쿠키 없이 시작하지 않도록 큐 초기화보다 먼저 끝낸다
await restoreEhCookies().catch((error) =>
  log.error("[ehentai] 쿠키 복원 실패:", error),
);
await initializeDownloadQueue();

const { userData } = platform().paths;
const tempThumbnailDir = path.join(userData, "downloader_temp_thumbnails");
await fs.mkdir(tempThumbnailDir, { recursive: true });
await fs.mkdir(path.join(userData, "temp_cover"), { recursive: true });
void pruneTempThumbnails(tempThumbnailDir);

const server = await startServer({
  password: serverEnv.password,
  port: serverEnv.port,
  host: serverEnv.host,
  rendererDir: path.join(import.meta.dirname, "..", "..", "renderer"),
});

let stopping = false;
const stop = (signal: string) => {
  // 두 번째 신호는 기다리지 않고 끝낸다
  if (stopping) process.exit(1);
  stopping = true;
  log.info(`[Server] ${signal}을 받아 종료합니다.`);
  void server
    .close()
    .then(() => closeDbConnection())
    .catch((error) => log.error("[Server] 종료 중 오류:", error))
    .finally(() => process.exit(0));
};
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));

// PC 앱은 화면이 뜬 뒤에 아래를 시작하지만 서버는 화면을 기다리지 않는다
if (configStore.get("autoLoadLibrary")) {
  void (async () => {
    for (const folderPath of configStore.get("libraryFolders", [])) {
      log.info(`[Server] 라이브러리 폴더 자동 스캔: ${folderPath}`);
      await scanDirectory(folderPath);
    }
    broadcast("library-scan-completed");
  })().catch((error) => log.error("[Server] 자동 스캔 실패:", error));
}
setTimeout(() => void handleRunSeriesDetection(), SERIES_DETECTION_DELAY_MS);
setTimeout(
  () => startSubscriptionPollingIfEnabled(),
  SUBSCRIPTION_START_DELAY_MS,
);
