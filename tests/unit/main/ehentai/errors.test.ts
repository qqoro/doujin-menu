import { describe, expect, it } from "vitest";
import {
  classifyEhResponse,
  is509Url,
} from "../../../../src/main/services/ehentai/errors.js";

const h = (cacheControl?: string) => ({
  get: (name: string) =>
    name.toLowerCase() === "cache-control" ? (cacheControl ?? null) : null,
});

describe("classifyEhResponse", () => {
  it("Cache-Control 없이 빈 본문이면 판다", () => {
    expect(classifyEhResponse("", h())).toEqual({ kind: "sadPanda" });
  });

  it("Cache-Control이 있는 빈 본문은 문제 아님", () => {
    expect(classifyEhResponse("", h("no-cache"))).toBeNull();
  });

  it("보기 한도 초과 문구", () => {
    expect(
      classifyEhResponse(
        "...You have exceeded your image viewing limits...",
        h("x"),
      ),
    ).toEqual({ kind: "limit" });
  });

  it("GP로 할당량을 살 수 없다는 문구도 한도 초과", () => {
    expect(
      classifyEhResponse(
        "...do not have sufficient GP to buy a download quota...",
        h("x"),
      ),
    ).toEqual({ kind: "limit" });
  });

  it("원본에 GP가 필요한데 모자라다는 문구", () => {
    expect(
      classifyEhResponse(
        "Downloading original files of this gallery requires GP, and you do not have enough.",
        h("x"),
      ),
    ).toEqual({ kind: "needGp" });
  });

  it("IP 차단: 시간과 분", () => {
    expect(
      classifyEhResponse(
        "Your IP address has been temporarily banned ... The ban expires in 2 hours and 5 minutes",
        h("x"),
      ),
    ).toEqual({ kind: "banned", durationMs: 7_500_000 });
  });

  it("IP 차단: 분만", () => {
    expect(
      classifyEhResponse(
        "This IP address has been temporarily banned ... The ban expires in 45 minutes",
        h("x"),
      ),
    ).toEqual({ kind: "banned", durationMs: 2_700_000 });
  });

  it("IP 차단: 시간만", () => {
    expect(
      classifyEhResponse(
        "Your IP address has been temporarily banned. The ban expires in 1 hour",
        h("x"),
      ),
    ).toEqual({ kind: "banned", durationMs: 3_600_000 });
  });

  it("IP 차단: 남은 시간 없음", () => {
    expect(
      classifyEhResponse("Your IP address has been temporarily banned", h("x")),
    ).toEqual({ kind: "banned", durationMs: null });
  });

  it("평범한 페이지는 문제 아님", () => {
    expect(classifyEhResponse("<html>normal page</html>", h())).toBeNull();
  });
});

describe("is509Url", () => {
  it("한도 초과 이미지 주소를 알아본다", () => {
    expect(is509Url("https://ehgt.org/g/509.gif")).toBe(true);
    expect(is509Url("https://exhentai.org/img/509.gif")).toBe(true);
    expect(is509Url("https://exhentai.org/img/509.gif?x=1")).toBe(true);
  });

  it("다른 주소는 아니다", () => {
    expect(is509Url("https://abc.hath.network/h/aa/509.gif.jpg")).toBe(false);
    expect(is509Url("https://abc.hath.network/h/aa/1.webp")).toBe(false);
    expect(is509Url("not a url")).toBe(false);
  });
});
