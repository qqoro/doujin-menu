import { ipcMain, shell, type BrowserWindow } from "electron";
import { log, platform } from "../platform/index.js";
import { openExternalIfAllowed } from "./externalLink.js";

export const handleOpenBookFolder = async (bookPath: string) => {
  try {
    // 파일 경로를 주면 탐색기에서 그 파일이 선택된 채로 열린다
    shell.showItemInFolder(bookPath);
    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(`Error showing item in folder ${bookPath}:`, error);
    return { success: false, error: message };
  }
};

/** 탐색기·기본 브라우저·개발자 도구를 여는 채널. 화면이 있는 PC 앱에서만 등록한다 */
export function registerDesktopShellHandlers(win: BrowserWindow) {
  ipcMain.handle("open-book-folder", (_event, bookPath: string) =>
    handleOpenBookFolder(bookPath),
  );

  ipcMain.handle("open-folder", async (_event, folderPath: string) => {
    try {
      const result = await shell.openPath(folderPath);
      if (result) {
        log.error(`Failed to open folder: ${result}`);
        return { success: false, error: result };
      }
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(`Error opening folder ${folderPath}:`, error);
      return { success: false, error: message };
    }
  });

  ipcMain.handle(
    "open-folder-in-explorer",
    async (_event, folderPath: string) => {
      try {
        await shell.openPath(folderPath);
        return { success: true };
      } catch (error) {
        log.error(`Failed to open folder ${folderPath}:`, error);
        return { success: false, error: (error as Error).message };
      }
    },
  );

  ipcMain.on("toggle-dev-tools", () => {
    win.webContents.toggleDevTools();
  });

  ipcMain.on("open-external-link", (_event, url: string) => {
    if (!openExternalIfAllowed(url)) {
      log.warn(`[EtcHandler] 허용되지 않은 외부 링크 차단: ${url}`);
    }
  });

  ipcMain.on("open-log-folder", () => {
    shell.openPath(platform().paths.logs);
  });
}
