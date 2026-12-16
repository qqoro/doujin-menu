import { beforeEach, describe, expect, it, vi } from "vitest";
import { exDto } from "../subscription/exFakes.js";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() }, session: {} }));
vi.mock("../../../../src/main/handlers/configHandler.js", () => ({
  store: { get: vi.fn(), set: vi.fn() },
}));
vi.mock("../../../../src/main/services/ehentai/session.js", () => ({
  getEhClient: () => ({}),
  readIgneous: vi.fn(),
  syncEhCookies: vi.fn(),
}));

const mockFetchEhGalleryDto = vi.fn();
vi.mock(
  "../../../../src/main/services/ehentai/gdata.js",
  async (importOriginal) => ({
    ...((await importOriginal()) as Record<string, unknown>),
    fetchEhGalleryDto: (...args: unknown[]) => mockFetchEhGalleryDto(...args),
  }),
);

const { handleGetEhentaiGallery, handleRegisterEhentaiToken } =
  await import("../../../../src/main/handlers/ehentaiHandler.js");
const { getEhToken } =
  await import("../../../../src/main/services/ehentai/tokens.js");
const { __clearKnownEhGalleries } =
  await import("../../../../src/main/services/ehentai/knownGalleries.js");

describe("register-ehentai-token", () => {
  it("토큰을 기억한다", () => {
    expect(
      handleRegisterEhentaiToken({ gid: 77, token: "0123456789" }),
    ).toEqual({ success: true });
    expect(getEhToken(77)).toBe("0123456789");
  });

  it("형식이 틀린 토큰은 받지 않는다", () => {
    expect(
      handleRegisterEhentaiToken({ gid: 78, token: "../../etc" }).success,
    ).toBe(false);
    expect(
      handleRegisterEhentaiToken({ gid: -1, token: "0123456789" }).success,
    ).toBe(false);
    expect(getEhToken(78)).toBeNull();
  });
});

describe("get-ehentai-gallery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearKnownEhGalleries();
  });

  it("작품 정보를 받고 토큰을 기억하며, 다시 열 때는 요청하지 않는다", async () => {
    mockFetchEhGalleryDto.mockResolvedValue(exDto(90));

    const first = await handleGetEhentaiGallery({
      gid: 90,
      token: "0123456789",
    });
    const second = await handleGetEhentaiGallery({
      gid: 90,
      token: "0123456789",
    });

    expect(first.data).toMatchObject({ id: 90, source: "ehentai" });
    expect(second.data).toMatchObject({ id: 90 });
    expect(mockFetchEhGalleryDto).toHaveBeenCalledTimes(1);
    expect(getEhToken(90)).toBe("0123456789");
  });

  it("실패하면 오류를 돌려준다", async () => {
    mockFetchEhGalleryDto.mockRejectedValue(new Error("gdata 실패"));

    expect(
      await handleGetEhentaiGallery({ gid: 91, token: "0123456789" }),
    ).toEqual({ success: false, error: "gdata 실패" });
  });
});
