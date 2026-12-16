import { beforeEach, describe, expect, it, vi } from "vitest";
import { exDto } from "./subscription/exFakes.js";

const mockRetrieve = vi.fn();
vi.mock("../../../src/main/services/hitomi/client.js", () => ({
  hitomi: { galleries: { retrieve: (id: number) => mockRetrieve(id) } },
}));

const mockToGalleryDto = vi.fn();
vi.mock(
  "../../../src/main/services/hitomi/gallery.js",
  async (importOriginal) => ({
    ...((await importOriginal()) as Record<string, unknown>),
    toGalleryDto: (gallery: unknown) => mockToGalleryDto(gallery),
  }),
);

const mockFetchEhGalleryDto = vi.fn();
vi.mock(
  "../../../src/main/services/ehentai/gdata.js",
  async (importOriginal) => ({
    ...((await importOriginal()) as Record<string, unknown>),
    fetchEhGalleryDto: (...args: unknown[]) => mockFetchEhGalleryDto(...args),
  }),
);

vi.mock("../../../src/main/services/ehentai/session.js", () => ({
  getEhClient: () => ({}),
}));

vi.mock("../../../src/main/main.js", () => ({
  console: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => "/mock/userData") },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock("../../../src/main/handlers/configHandler.js", () => ({
  store: { get: vi.fn((_key: string, fallback: unknown) => fallback) },
}));

vi.mock("../../../src/main/services/bookScan/libraryScan.js", () => ({
  scanFile: vi.fn(),
}));

vi.mock("../../../src/main/db/index.js", () => ({ default: vi.fn() }));

const { handleGetGalleryDetails } =
  await import("../../../src/main/handlers/downloaderHandler.js");
const { __clearKnownEhGalleries, rememberEhGallery } =
  await import("../../../src/main/services/ehentai/knownGalleries.js");
const { rememberEhToken } =
  await import("../../../src/main/services/ehentai/tokens.js");

describe("handleGetGalleryDetails — EX 대체", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearKnownEhGalleries();
    mockRetrieve.mockRejectedValue(new Error("404"));
  });

  it("히토미에 있으면 히토미 정보를 준다", async () => {
    mockRetrieve.mockResolvedValue({ id: 1 });
    mockToGalleryDto.mockResolvedValue({ id: 1, title: { display: "H" } });
    rememberEhGallery(exDto(1));

    const result = await handleGetGalleryDetails(1);

    expect(result).toEqual({
      success: true,
      data: { id: 1, title: { display: "H" } },
    });
  });

  it("구독이 받아 둔 EX 작품은 요청 없이 그 정보를 준다", async () => {
    rememberEhGallery(exDto(2001));

    const result = await handleGetGalleryDetails(2001);

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      id: 2001,
      source: "ehentai",
      ehToken: "0123456789",
    });
    expect(mockFetchEhGalleryDto).not.toHaveBeenCalled();
  });

  it("토큰만 아는 EX 작품은 gdata로 받아 기억한다", async () => {
    rememberEhToken(2002, "abcdefabcd");
    mockFetchEhGalleryDto.mockResolvedValue(exDto(2002));

    const first = await handleGetGalleryDetails(2002);
    const second = await handleGetGalleryDetails(2002);

    expect(first.data).toMatchObject({ id: 2002, source: "ehentai" });
    expect(second.data).toMatchObject({ id: 2002, source: "ehentai" });
    expect(mockFetchEhGalleryDto).toHaveBeenCalledTimes(1);
    expect(mockFetchEhGalleryDto).toHaveBeenCalledWith({}, 2002, "abcdefabcd");
  });

  it("세션에서 본 적 없는 id는 히토미 오류를 그대로 돌려준다", async () => {
    const result = await handleGetGalleryDetails(2003);

    expect(result).toEqual({ success: false, error: "404" });
    expect(mockFetchEhGalleryDto).not.toHaveBeenCalled();
  });

  it("EX 조회도 실패하면 히토미 오류를 돌려준다", async () => {
    rememberEhToken(2004, "abcdefabcd");
    mockFetchEhGalleryDto.mockRejectedValue(new Error("gdata 실패"));

    const result = await handleGetGalleryDetails(2004);

    expect(result).toEqual({ success: false, error: "404" });
  });
});
