import { describe, expect, it } from "vitest";
import { toMediaUrl } from "@/lib/mediaUrl";

describe("toMediaUrl", () => {
  it("Electron에서는 그대로 둔다", () => {
    expect(toMediaUrl("file://C:\\x.webp", false)).toBe("file://C:\\x.webp");
  });

  it("빈 문자열은 빈 문자열", () => {
    expect(toMediaUrl("", true)).toBe("");
  });

  it("뷰어 페이지 프로토콜을 HTTP 경로로 바꾼다", () => {
    expect(toMediaUrl("doujin-menu://12/3", true)).toBe("/media/page/12/3");
  });

  it("윈도우 경로 그대로의 file URL은 쿼리를 살려 바꾼다", () => {
    expect(toMediaUrl("file://C:\\lib\\thumbnails\\1.webp?v=5", true)).toBe(
      "/media/file?path=C%3A%5Clib%5Cthumbnails%5C1.webp&v=5",
    );
  });

  it("표준 file:/// URL은 퍼센트 인코딩을 풀고 다시 인코딩한다", () => {
    expect(toMediaUrl("file:///C:/a%20b/2.webp", true)).toBe(
      "/media/file?path=C%3A%2Fa%20b%2F2.webp",
    );
  });

  it("경로 속 #은 조각으로 보지 않는다", () => {
    expect(toMediaUrl("file://C:\\a#b.webp", true)).toBe(
      "/media/file?path=C%3A%5Ca%23b.webp",
    );
  });

  it("다른 URL은 그대로 둔다", () => {
    expect(toMediaUrl("https://x.test/a.webp", true)).toBe(
      "https://x.test/a.webp",
    );
    expect(toMediaUrl("data:image/png;base64,AA", true)).toBe(
      "data:image/png;base64,AA",
    );
  });
});

describe("toMediaUrl (리눅스 서버의 경로)", () => {
  const pathOf = (url: string) =>
    new URLSearchParams(toMediaUrl(url, true).split("?")[1]).get("path");

  it("리눅스 표지 경로는 맨 앞의 /를 지킨다", () => {
    expect(pathOf("file:///data/thumbnails/5.webp")).toBe(
      "/data/thumbnails/5.webp",
    );
  });

  it("캐시 버전이 붙어도 경로와 쿼리를 나눈다", () => {
    expect(toMediaUrl("file:///data/thumbnails/5.webp?v=3", true)).toBe(
      `/media/file?path=${encodeURIComponent("/data/thumbnails/5.webp")}&v=3`,
    );
  });

  it("퍼센트 인코딩된 리눅스 경로를 풀고 /를 지킨다", () => {
    expect(pathOf("file:///data/temp/%ED%95%9C%EA%B8%80%20a.webp")).toBe(
      "/data/temp/한글 a.webp",
    );
  });

  it("윈도우 드라이브 경로에는 /를 붙이지 않는다", () => {
    expect(pathOf("file:///C:/Users/a/thumbnails/5.webp")).toBe(
      "C:/Users/a/thumbnails/5.webp",
    );
    expect(pathOf("file://C:\\Users\\a\\5.webp")).toBe("C:\\Users\\a\\5.webp");
  });

  it("인코딩이 깨진 경로도 던지지 않는다", () => {
    expect(pathOf("file:///data/100%.webp")).toBe("/data/100%.webp");
  });
});
