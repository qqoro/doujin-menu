import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  showOpenDialog: vi.fn(),
  showSaveDialog: vi.fn(),
  fromWebContents: vi.fn((): unknown => ({ id: "window" })),
  addLibraryFolders: vi.fn(),
  backupDatabaseTo: vi.fn(),
  restoreDatabaseFrom: vi.fn(),
  storeSet: vi.fn(),
  scanDirectory: vi.fn(),
  writeDebugArchive: vi.fn(),
}));

vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: mocks.fromWebContents },
  dialog: {
    showOpenDialog: mocks.showOpenDialog,
    showSaveDialog: mocks.showSaveDialog,
  },
  ipcMain: {
    handle: (channel: string, listener: Handler) =>
      mocks.handlers.set(channel, listener),
  },
}));

vi.mock("../../../../src/main/handlers/configHandler.js", () => ({
  addLibraryFolders: mocks.addLibraryFolders,
  backupDatabaseTo: mocks.backupDatabaseTo,
  restoreDatabaseFrom: mocks.restoreDatabaseFrom,
  store: { set: mocks.storeSet },
}));

vi.mock("../../../../src/main/services/bookScan/libraryScan.js", () => ({
  scanDirectory: mocks.scanDirectory,
}));

vi.mock("../../../../src/main/handlers/debugDataHandler.js", () => ({
  buildDebugFilename: () => "debug.dmd",
  writeDebugArchive: mocks.writeDebugArchive,
}));

const { registerDesktopDialogHandlers } =
  await import("../../../../src/main/desktop/dialogHandlers.js");

const event = { sender: { id: "sender" } };
const invoke = (channel: string, ...args: unknown[]) =>
  mocks.handlers.get(channel)!(event, ...args);

describe("화면이 필요한 대화상자 핸들러", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.handlers.clear();
    registerDesktopDialogHandlers();
  });

  it("PC 전용 채널 여덟 개를 등록한다", () => {
    expect([...mocks.handlers.keys()].sort()).toEqual([
      "add-books-from-directory",
      "add-library-folder",
      "backup-database",
      "export-debug-data",
      "restore-database",
      "select-external-archive-viewer",
      "select-external-image-viewer",
      "select-folder",
    ]);
  });

  describe("add-library-folder", () => {
    it("폴더 선택을 취소하면 추가 로직을 부르지 않는다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });

      expect(await invoke("add-library-folder")).toEqual({
        success: false,
        error: "No folder selected.",
      });
      expect(mocks.addLibraryFolders).not.toHaveBeenCalled();
    });

    it("고른 경로 전부로 addLibraryFolders를 부르고 결과를 그대로 돌려준다", async () => {
      mocks.showOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ["D:\\m", "E:\\n"],
      });
      const added = {
        success: true,
        folders: ["D:\\m", "E:\\n"],
        added: ["D:\\m", "E:\\n"],
        alreadyExists: [],
      };
      mocks.addLibraryFolders.mockReturnValue(added);

      expect(await invoke("add-library-folder")).toEqual(added);
      expect(mocks.addLibraryFolders).toHaveBeenCalledWith(["D:\\m", "E:\\n"]);
      expect(mocks.showOpenDialog).toHaveBeenCalledWith({
        title: "라이브러리 폴더 선택",
        properties: ["openDirectory", "multiSelections"],
      });
    });
  });

  describe("외부 뷰어 선택", () => {
    it("고른 실행 파일을 설정에 저장한다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: ["C:\\v.exe"] });

      expect(await invoke("select-external-image-viewer")).toEqual({
        success: true,
        data: "C:\\v.exe",
      });
      expect(mocks.storeSet).toHaveBeenCalledWith(
        "externalImageViewerPath",
        "C:\\v.exe",
      );
      expect(mocks.fromWebContents).toHaveBeenCalledWith(event.sender);
    });

    it("압축파일 뷰어는 다른 설정 키에 저장한다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: ["C:\\a.exe"] });

      await invoke("select-external-archive-viewer");

      expect(mocks.storeSet).toHaveBeenCalledWith(
        "externalArchiveViewerPath",
        "C:\\a.exe",
      );
    });

    it("취소하면 저장하지 않는다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: [] });

      expect(await invoke("select-external-image-viewer")).toEqual({
        success: false,
        error: "No program selected.",
      });
      expect(mocks.storeSet).not.toHaveBeenCalled();
    });
  });

  describe("백업과 복원", () => {
    it("고른 폴더로 백업한다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: ["D:\\backup"] });
      mocks.backupDatabaseTo.mockResolvedValue({ success: true });

      expect(await invoke("backup-database")).toEqual({ success: true });
      expect(mocks.backupDatabaseTo).toHaveBeenCalledWith("D:\\backup");
    });

    it("백업 폴더 선택을 취소하면 아무것도 복사하지 않는다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: [] });

      expect(await invoke("backup-database")).toEqual({
        success: false,
        error: "No backup location selected.",
      });
      expect(mocks.backupDatabaseTo).not.toHaveBeenCalled();
    });

    it("고른 폴더에서 복원한다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: ["D:\\backup"] });
      mocks.restoreDatabaseFrom.mockResolvedValue({ success: true });

      expect(await invoke("restore-database")).toEqual({ success: true });
      expect(mocks.restoreDatabaseFrom).toHaveBeenCalledWith("D:\\backup");
    });

    it("복원 폴더 선택을 취소하면 DB를 건드리지 않는다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: [] });

      expect(await invoke("restore-database")).toEqual({
        success: false,
        error: "No backup folder selected.",
      });
      expect(mocks.restoreDatabaseFrom).not.toHaveBeenCalled();
    });
  });

  describe("폴더 고르기", () => {
    it("select-folder는 고른 경로를 돌려준다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: ["D:\\dl"] });

      expect(await invoke("select-folder")).toEqual({
        success: true,
        path: "D:\\dl",
      });
    });

    it("select-folder를 취소하면 success가 false다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: [] });

      expect(await invoke("select-folder")).toEqual({ success: false });
    });

    it("add-books-from-directory는 고른 폴더를 스캔한다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: ["D:\\m"] });
      mocks.scanDirectory.mockResolvedValue({
        added: 1,
        updated: 0,
        deleted: 0,
      });

      await invoke("add-books-from-directory");

      expect(mocks.scanDirectory).toHaveBeenCalledWith("D:\\m");
    });

    it("add-books-from-directory를 취소하면 스캔하지 않는다", async () => {
      mocks.showOpenDialog.mockResolvedValue({ filePaths: [] });

      await invoke("add-books-from-directory");

      expect(mocks.scanDirectory).not.toHaveBeenCalled();
    });
  });

  describe("export-debug-data", () => {
    it("저장 위치를 고르면 그 경로에 쓴다", async () => {
      mocks.showSaveDialog.mockResolvedValue({
        canceled: false,
        filePath: "D:\\out.dmd",
      });

      expect(await invoke("export-debug-data", { includeDb: true })).toEqual({
        success: true,
        path: "D:\\out.dmd",
      });
      expect(mocks.writeDebugArchive).toHaveBeenCalledWith("D:\\out.dmd", true);
    });

    it("취소하면 쓰지 않는다", async () => {
      mocks.showSaveDialog.mockResolvedValue({ canceled: true });

      expect(await invoke("export-debug-data", { includeDb: false })).toEqual({
        success: false,
        canceled: true,
      });
      expect(mocks.writeDebugArchive).not.toHaveBeenCalled();
    });

    it("쓰다가 실패하면 오류 문구를 돌려준다", async () => {
      mocks.showSaveDialog.mockResolvedValue({
        canceled: false,
        filePath: "D:\\out.dmd",
      });
      mocks.writeDebugArchive.mockRejectedValue(new Error("디스크 가득 참"));

      expect(await invoke("export-debug-data", { includeDb: false })).toEqual({
        success: false,
        error: "디스크 가득 참",
      });
    });

    it("요청한 창을 찾지 못해도 저장 창을 띄운다", async () => {
      mocks.fromWebContents.mockReturnValueOnce(null);
      mocks.showSaveDialog.mockResolvedValue({ canceled: true });

      await invoke("export-debug-data", { includeDb: false });

      expect(mocks.showSaveDialog).toHaveBeenCalledTimes(1);
      expect(mocks.showSaveDialog.mock.calls[0]).toHaveLength(1);
    });
  });
});
