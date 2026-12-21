import {
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
} from "electron";
import {
  addLibraryFolders,
  backupDatabaseTo,
  restoreDatabaseFrom,
  store,
} from "../handlers/configHandler.js";
import {
  buildDebugFilename,
  writeDebugArchive,
} from "../handlers/debugDataHandler.js";
import { log } from "../platform/index.js";
import { scanDirectory } from "../services/bookScan/libraryScan.js";

const windowOf = (event: IpcMainInvokeEvent) =>
  BrowserWindow.fromWebContents(event.sender)!;

export const handleAddLibraryFolder = async () => {
  const { filePaths } = await dialog.showOpenDialog({
    title: "라이브러리 폴더 선택",
    properties: ["openDirectory", "multiSelections"],
  });

  if (!filePaths || filePaths.length === 0) {
    return { success: false, error: "No folder selected." };
  }
  return addLibraryFolders(filePaths);
};

const selectExternalViewer = async (
  event: IpcMainInvokeEvent,
  title: string,
  configKey: "externalImageViewerPath" | "externalArchiveViewerPath",
) => {
  const { filePaths } = await dialog.showOpenDialog(windowOf(event), {
    title,
    properties: ["openFile"],
    filters: [{ name: "실행 파일", extensions: ["exe"] }],
  });

  if (!filePaths || filePaths.length === 0) {
    return { success: false, error: "No program selected." };
  }

  const programPath = filePaths[0];
  store.set(configKey, programPath);
  return { success: true, data: programPath };
};

export const handleBackupDatabase = async (event: IpcMainInvokeEvent) => {
  const { filePaths } = await dialog.showOpenDialog(windowOf(event), {
    title: "백업 저장 폴더 선택",
    properties: ["openDirectory", "createDirectory"],
  });

  if (!filePaths || filePaths.length === 0) {
    return { success: false, error: "No backup location selected." };
  }
  return backupDatabaseTo(filePaths[0]);
};

export const handleRestoreDatabase = async (event: IpcMainInvokeEvent) => {
  const { filePaths } = await dialog.showOpenDialog(windowOf(event), {
    title: "복원할 백업 폴더 선택",
    properties: ["openDirectory"],
  });

  if (!filePaths || filePaths.length === 0) {
    return { success: false, error: "No backup folder selected." };
  }
  return restoreDatabaseFrom(filePaths[0]);
};

export const handleAddBooksFromDirectory = async () => {
  const { filePaths } = await dialog.showOpenDialog({
    properties: ["openDirectory"],
  });

  if (!filePaths || filePaths.length === 0) {
    return;
  }

  const directoryPath = filePaths[0];
  const { added, updated, deleted } = await scanDirectory(directoryPath);
  log.log(
    `[Main] ${directoryPath}에 대한 초기 스캔 완료: 추가 ${added}, 업데이트 ${updated}, 삭제 ${deleted}`,
  );
};

export const handleSelectFolder = async () => {
  const { filePaths } = await dialog.showOpenDialog({
    properties: ["openDirectory"],
  });

  if (filePaths && filePaths.length > 0) {
    return { success: true, path: filePaths[0] };
  } else {
    return { success: false };
  }
};

export const handleExportDebugData = async (
  event: IpcMainInvokeEvent,
  { includeDb }: { includeDb: boolean },
) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  const options = {
    title: "디버그 데이터 저장",
    defaultPath: buildDebugFilename(),
    filters: [{ name: "동인메뉴판 디버그 파일", extensions: ["dmd"] }],
  };
  const { canceled, filePath } = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options);
  if (canceled || !filePath) return { success: false, canceled: true };

  try {
    await writeDebugArchive(filePath, includeDb);
    return { success: true, path: filePath };
  } catch (error) {
    log.error("[DebugData] 내보내기 실패:", error);
    return { success: false, error: (error as Error).message };
  }
};

/** 파일·폴더 선택 창을 띄우는 채널. 화면이 있는 PC 앱에서만 등록한다 */
export function registerDesktopDialogHandlers() {
  ipcMain.handle("add-library-folder", () => handleAddLibraryFolder());
  ipcMain.handle("select-external-image-viewer", (event) =>
    selectExternalViewer(event, "이미지 뷰어 선택", "externalImageViewerPath"),
  );
  ipcMain.handle("select-external-archive-viewer", (event) =>
    selectExternalViewer(
      event,
      "압축파일 뷰어 선택",
      "externalArchiveViewerPath",
    ),
  );
  ipcMain.handle("backup-database", (event) => handleBackupDatabase(event));
  ipcMain.handle("restore-database", (event) => handleRestoreDatabase(event));
  ipcMain.handle("add-books-from-directory", () =>
    handleAddBooksFromDirectory(),
  );
  ipcMain.handle("select-folder", () => handleSelectFolder());
  ipcMain.handle("export-debug-data", (event, payload) =>
    handleExportDebugData(event, payload),
  );
}
