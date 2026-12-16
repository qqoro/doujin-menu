import { describe, expect, it } from "vitest";
import {
  ehGalleryViewerPath,
  ehRemotePageUrls,
  galleryViewerPath,
  pagesToPreload,
  remotePageUrl,
  remotePageUrls,
  retryDelay,
  withRetryParam,
} from "@/lib/remotePage";

describe("remotePageUrl", () => {
  it("Electron에서는 갤러리 id와 페이지 번호를 담은 프로토콜 주소", () => {
    expect(remotePageUrl(123456, 7, false)).toBe(
      "doujin-menu://hitomi/123456/7",
    );
  });

  it("휴대폰 브라우저에서는 서버 경로", () => {
    expect(remotePageUrl(123456, 7, true)).toBe("/media/page/hitomi/123456/7");
  });
});

describe("remotePageUrls", () => {
  it("페이지 수만큼 0번부터 순서대로 만든다", () => {
    expect(remotePageUrls(5, 3, false)).toEqual([
      "doujin-menu://hitomi/5/0",
      "doujin-menu://hitomi/5/1",
      "doujin-menu://hitomi/5/2",
    ]);
  });

  it("페이지 수가 0이거나 음수면 빈 목록", () => {
    expect(remotePageUrls(5, 0, false)).toEqual([]);
    expect(remotePageUrls(5, -1, false)).toEqual([]);
  });
});

describe("galleryViewerPath", () => {
  it("책 뷰어 경로와 겹치지 않는 자리에 둔다", () => {
    expect(galleryViewerPath(123456)).toBe("/viewer/hitomi/123456");
  });
});

describe("ehRemotePageUrls", () => {
  it("EX 갤러리는 ehentai 호스트로, 휴대폰에서는 서버 경로로 만든다", () => {
    expect(ehRemotePageUrls(77, 2, false)).toEqual([
      "doujin-menu://ehentai/77/0",
      "doujin-menu://ehentai/77/1",
    ]);
    expect(ehRemotePageUrls(77, 1, true)).toEqual(["/media/page/ehentai/77/0"]);
  });
});

describe("ehGalleryViewerPath", () => {
  it("토큰을 쿼리에 싣는다", () => {
    expect(ehGalleryViewerPath(77, "0123456789")).toBe(
      "/viewer/ehentai/77?token=0123456789",
    );
  });
});

describe("withRetryParam", () => {
  it("첫 요청은 주소를 건드리지 않는다", () => {
    expect(withRetryParam("doujin-menu://hitomi/1/2", 0)).toBe(
      "doujin-menu://hitomi/1/2",
    );
  });

  it("재시도마다 주소가 달라진다", () => {
    expect(withRetryParam("doujin-menu://hitomi/1/2", 1)).toBe(
      "doujin-menu://hitomi/1/2?retry=1",
    );
    expect(withRetryParam("doujin-menu://hitomi/1/2", 2)).toBe(
      "doujin-menu://hitomi/1/2?retry=2",
    );
  });

  it("이미 쿼리가 있으면 이어 붙인다", () => {
    expect(withRetryParam("/media/file?path=a.webp", 3)).toBe(
      "/media/file?path=a.webp&retry=3",
    );
  });
});

describe("retryDelay", () => {
  it("두 배씩 늘다가 8초에서 멈춘다", () => {
    expect([0, 1, 2, 3, 4, 10].map(retryDelay)).toEqual([
      1000, 2000, 4000, 8000, 8000, 8000,
    ]);
  });
});

describe("pagesToPreload", () => {
  it("지금 페이지 뒤의 장들을 돌려준다", () => {
    expect(pagesToPreload(4, 100, 3)).toEqual([5, 6, 7]);
  });

  it("끝을 넘지 않는다", () => {
    expect(pagesToPreload(9, 10, 3)).toEqual([10]);
    expect(pagesToPreload(10, 10, 3)).toEqual([]);
  });
});
