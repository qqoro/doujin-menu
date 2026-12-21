import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  spawn: vi.fn(),
  unref: vi.fn(),
  config: {} as Record<string, string>,
  book: null as { path: string } | null,
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, listener: Handler) =>
      mocks.handlers.set(channel, listener),
  },
}));

vi.mock("child_process", () => ({ spawn: mocks.spawn }));

vi.mock("../../../../src/main/handlers/configHandler.js", () => ({
  store: {
    get: (key: string, fallback: string) => mocks.config[key] ?? fallback,
  },
}));

vi.mock("../../../../src/main/db/index.js", () => ({
  default: () => ({ where: () => ({ first: async () => mocks.book }) }),
}));

const { registerDesktopExternalViewerHandlers } =
  await import("../../../../src/main/desktop/externalViewerHandlers.js");

const root = mkdtempSync(join(tmpdir(), "doujin-menu-viewer-test-"));
const viewer = join(root, "viewer.exe");
const archive = join(root, "book.cbz");
const folder = join(root, "book");
writeFileSync(viewer, "");
writeFileSync(archive, "");
mkdirSync(folder);
writeFileSync(join(folder, "002.jpg"), "");
writeFileSync(join(folder, "001.jpg"), "");

const invoke = (channel: string, payload: unknown) =>
  mocks.handlers.get(channel)!({}, payload);

describe("외부 뷰어로 열기", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.handlers.clear();
    mocks.config = {};
    mocks.book = null;
    mocks.spawn.mockReturnValue({ unref: mocks.unref });
    registerDesktopExternalViewerHandlers();
  });

  it("프로세스를 띄우는 두 채널을 등록한다", () => {
    expect([...mocks.handlers.keys()].sort()).toEqual([
      "open-book-with-external-viewer",
      "open-with-external-program",
    ]);
  });

  it("압축 책은 압축파일 뷰어에 책 경로를 넘겨 띄운다", async () => {
    mocks.config.externalArchiveViewerPath = viewer;
    mocks.book = { path: archive };

    expect(
      await invoke("open-book-with-external-viewer", { bookId: 1 }),
    ).toEqual({ success: true });
    expect(mocks.spawn).toHaveBeenCalledWith(viewer, [archive], {
      detached: true,
      stdio: "ignore",
    });
    expect(mocks.unref).toHaveBeenCalledTimes(1);
  });

  it("폴더 책은 이미지 뷰어에 정렬상 첫 이미지를 넘긴다", async () => {
    mocks.config.externalImageViewerPath = viewer;
    mocks.book = { path: folder };

    await invoke("open-book-with-external-viewer", { bookId: 1 });

    expect(mocks.spawn).toHaveBeenCalledWith(
      viewer,
      [join(folder, "001.jpg")],
      { detached: true, stdio: "ignore" },
    );
  });

  it("현재 페이지 열기는 폴더 책의 해당 페이지 파일을 넘긴다", async () => {
    mocks.config.externalImageViewerPath = viewer;
    mocks.book = { path: folder };

    expect(
      await invoke("open-with-external-program", { bookId: 1, pageIndex: 1 }),
    ).toEqual({ success: true });
    expect(mocks.spawn).toHaveBeenCalledWith(
      viewer,
      [join(folder, "002.jpg")],
      { detached: true, stdio: "ignore" },
    );
  });

  it("뷰어가 설정되지 않았으면 아무것도 띄우지 않는다", async () => {
    mocks.book = { path: archive };

    expect(
      await invoke("open-book-with-external-viewer", { bookId: 1 }),
    ).toEqual({
      success: false,
      error: "압축파일 뷰어가 설정되지 않았습니다.",
    });
    expect(
      await invoke("open-with-external-program", { bookId: 1, pageIndex: 0 }),
    ).toEqual({
      success: false,
      error: "외부 프로그램이 설정되지 않았습니다.",
    });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  it("설정된 뷰어 파일이 없으면 띄우지 않는다", async () => {
    mocks.config.externalArchiveViewerPath = join(root, "missing.exe");
    mocks.book = { path: archive };

    expect(
      await invoke("open-book-with-external-viewer", { bookId: 1 }),
    ).toEqual({ success: false, error: "프로그램을 찾을 수 없습니다." });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  it("책이 없으면 띄우지 않는다", async () => {
    mocks.config.externalImageViewerPath = viewer;

    expect(
      await invoke("open-with-external-program", { bookId: 9, pageIndex: 0 }),
    ).toEqual({ success: false, error: "책을 찾을 수 없습니다." });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  it("범위를 벗어난 페이지는 띄우지 않는다", async () => {
    mocks.config.externalImageViewerPath = viewer;
    mocks.book = { path: folder };

    expect(
      await invoke("open-with-external-program", { bookId: 1, pageIndex: 5 }),
    ).toEqual({ success: false, error: "페이지를 찾을 수 없습니다." });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});
