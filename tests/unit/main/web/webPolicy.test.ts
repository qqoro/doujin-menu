import { describe, expect, it } from "vitest";
import {
  desktopWebPolicy,
  isBlockedConfigWrite,
  isBlockedWebConfigWrite,
  serverWebPolicy,
  PC_ONLY_INVOKE_CHANNELS,
  sanitizeWebResponse,
} from "../../../../src/main/web/webPolicy.js";

describe("PC_ONLY_INVOKE_CHANNELS", () => {
  it("PC 화면을 띄우거나 창에 기대는 채널만 담는다", () => {
    expect([...PC_ONLY_INVOKE_CHANNELS].sort()).toEqual(
      [
        "add-library-folder",
        "select-external-image-viewer",
        "select-external-archive-viewer",
        "backup-database",
        "restore-database",
        "add-books-from-directory",
        "select-folder",
        "open-book-folder",
        "open-folder-in-explorer",
        "open-with-external-program",
        "open-book-with-external-viewer",
        "open-folder",
        "download-update",
        "install-update",
        "is-fullscreen-window",
        "is-new-window",
        "get-window-maximized-state",
        "get-mobile-web-status",
        "revoke-mobile-device",
        "get-mobile-web-running",
        "export-debug-data",
        "submit-feedback",
      ].sort(),
    );
  });
});

describe("isBlockedWebConfigWrite", () => {
  it("모바일 접속 설정 쓰기만 막는다", () => {
    expect(
      isBlockedWebConfigWrite("set-config", [
        { key: "mobileWebUrl", value: "x" },
      ]),
    ).toBe(true);
    expect(
      isBlockedWebConfigWrite("set-config", [
        { key: "mobileWebEnabled", value: false },
      ]),
    ).toBe(true);
    expect(isBlockedWebConfigWrite("set-config", [{ key: "theme" }])).toBe(
      false,
    );
    expect(isBlockedWebConfigWrite("get-config", [])).toBe(false);
    expect(isBlockedWebConfigWrite("set-config", [null])).toBe(false);
    expect(isBlockedWebConfigWrite("set-config", [])).toBe(false);
  });

  it("e-hentai 설정 쓰기는 막지 않는다", () => {
    expect(
      isBlockedWebConfigWrite("set-config", [
        { key: "ehentaiCookie", value: "x" },
      ]),
    ).toBe(false);
    expect(
      isBlockedWebConfigWrite("set-config", [
        { key: "ehentaiOriginalsMode", value: "always" },
      ]),
    ).toBe(false);
  });
});

describe("e-hentai 채널", () => {
  it("폰에서도 모두 쓸 수 있다", () => {
    for (const channel of [
      "set-ehentai-cookie",
      "get-ehentai-status",
      "check-ehentai-connection",
      "get-ehentai-limits",
      "search-unified",
      "get-ehentai-wait",
      "resume-ehentai-now",
    ]) {
      expect(PC_ONLY_INVOKE_CHANNELS.has(channel)).toBe(false);
    }
  });
});

describe("sanitizeWebResponse", () => {
  it("get-config 응답에서 잠금 비밀번호 해시를 뺀다", () => {
    const config = { theme: "auto", appLockPassword: "s:h" };
    expect(sanitizeWebResponse("get-config", [], config)).toEqual({
      theme: "auto",
    });
    expect(config.appLockPassword).toBe("s:h");
  });

  it("get-config-value로 비밀번호 키를 물으면 빈 문자열을 돌려준다", () => {
    expect(
      sanitizeWebResponse("get-config-value", ["appLockPassword"], "s:h"),
    ).toBe("");
  });

  it("get-config 응답에서 e-hentai 쿠키를 뺀다", () => {
    expect(
      sanitizeWebResponse("get-config", [], {
        theme: "x",
        ehentaiCookie: "ipb_member_id=1; ipb_pass_hash=h",
      }),
    ).toEqual({ theme: "x" });
  });

  it("get-config-value로 e-hentai 쿠키를 물으면 빈 문자열을 돌려준다", () => {
    expect(
      sanitizeWebResponse("get-config-value", ["ehentaiCookie"], "secret"),
    ).toBe("");
  });

  it("다른 채널 응답은 그대로 둔다", () => {
    const value = { a: 1 };
    expect(sanitizeWebResponse("get-books", [], value)).toBe(value);
  });
});

describe("실행 형태별 정책", () => {
  it("PC 앱 정책은 PC 전용 채널을 그대로 막고 모바일 설정만 잠근다", () => {
    expect(desktopWebPolicy.blockedChannels).toBe(PC_ONLY_INVOKE_CHANNELS);
    expect(desktopWebPolicy.isBlockedConfigKey("mobileWebPort")).toBe(true);
    expect(desktopWebPolicy.isBlockedConfigKey("externalImageViewerPath")).toBe(
      false,
    );
  });

  it("서버 정책은 채널을 막지 않고, 프로그램 경로와 모바일 설정을 잠근다", () => {
    expect(serverWebPolicy.blockedChannels.size).toBe(0);
    for (const key of [
      "mobileWebPort",
      "mobileWebEnabled",
      "externalImageViewerPath",
      "externalArchiveViewerPath",
    ]) {
      expect(serverWebPolicy.isBlockedConfigKey(key)).toBe(true);
    }
    for (const key of ["downloadPath", "ehentaiCookie", "libraryFolders"]) {
      expect(serverWebPolicy.isBlockedConfigKey(key)).toBe(false);
    }
  });

  it("isBlockedConfigWrite는 set-config에만 적용된다", () => {
    const args = [{ key: "externalImageViewerPath", value: "x" }];
    expect(isBlockedConfigWrite(serverWebPolicy, "set-config", args)).toBe(
      true,
    );
    expect(isBlockedConfigWrite(desktopWebPolicy, "set-config", args)).toBe(
      false,
    );
    expect(isBlockedConfigWrite(serverWebPolicy, "get-config", args)).toBe(
      false,
    );
    expect(isBlockedConfigWrite(serverWebPolicy, "set-config", [])).toBe(false);
    expect(isBlockedConfigWrite(serverWebPolicy, "set-config", [null])).toBe(
      false,
    );
  });
});
