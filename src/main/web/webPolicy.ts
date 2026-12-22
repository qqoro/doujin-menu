export const PC_ONLY_MESSAGE = "PC에서만 사용할 수 있는 기능입니다.";

/**
 * 휴대폰에서 불러도 PC 화면에 창을 띄우거나(파일 선택, 탐색기, 외부 프로그램)
 * 요청한 BrowserWindow에 기대는 채널. 웹 요청에서는 거부한다.
 */
export const PC_ONLY_INVOKE_CHANNELS: ReadonlySet<string> = new Set([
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
  // 연결 코드와 기기 목록이 들어 있다. 폰이 코드를 읽어 가면 인증이 무의미해진다
  "get-mobile-web-status",
  "revoke-mobile-device",
  "get-mobile-web-running",
  "export-debug-data",
  "submit-feedback",
]);

export const MOBILE_SETTINGS_MESSAGE =
  "모바일 접속 설정은 PC에서만 바꿀 수 있습니다.";

const configKeyOf = (args: unknown[]): unknown =>
  (args[0] as { key?: unknown } | null | undefined)?.key;

/** 폰이 스위치를 끄거나, 포트를 바꾸거나, 허용 Host를 늘리지 못하게 한다 */
export function isBlockedWebConfigWrite(
  channel: string,
  args: unknown[],
): boolean {
  if (channel !== "set-config") return false;
  const key = configKeyOf(args);
  return typeof key === "string" && key.startsWith("mobileWeb");
}

/** 잠금 비밀번호 해시와 e-hentai 로그인 쿠키 */
const SECRET_CONFIG_KEYS: readonly string[] = [
  "appLockPassword",
  "ehentaiCookie",
];

/** 웹으로 나가는 응답에서 비밀 설정을 걷어낸다 */
export function sanitizeWebResponse(
  channel: string,
  args: unknown[],
  value: unknown,
): unknown {
  if (channel === "get-config" && value && typeof value === "object") {
    const rest = { ...(value as Record<string, unknown>) };
    for (const key of SECRET_CONFIG_KEYS) delete rest[key];
    return rest;
  }
  if (
    channel === "get-config-value" &&
    SECRET_CONFIG_KEYS.includes(args[0] as string)
  ) {
    return "";
  }
  return value;
}

/** 웹 요청에 적용하는 제한. PC 앱에 붙은 휴대폰과 서버에 붙은 브라우저가 다르다 */
export interface WebPolicy {
  /** 웹 요청으로는 받지 않는 채널 */
  blockedChannels: ReadonlySet<string>;
  blockedChannelMessage: string;
  /** set-config로 못 바꾸는 키인지 */
  isBlockedConfigKey(key: string): boolean;
  blockedConfigMessage: string;
}

export const desktopWebPolicy: WebPolicy = {
  blockedChannels: PC_ONLY_INVOKE_CHANNELS,
  blockedChannelMessage: PC_ONLY_MESSAGE,
  isBlockedConfigKey: (key) => key.startsWith("mobileWeb"),
  blockedConfigMessage: MOBILE_SETTINGS_MESSAGE,
};

/** 서버에서 프로그램을 띄우는 데 쓰일 수 있는 설정 */
const SERVER_LOCKED_CONFIG_KEYS: ReadonlySet<string> = new Set([
  "externalImageViewerPath",
  "externalArchiveViewerPath",
]);

/**
 * 서버에는 PC가 따로 없어서 로그인한 브라우저가 관리자다.
 * 화면이 필요한 채널은 서버가 아예 등록하지 않으므로 여기서 막을 것이 없다.
 */
export const serverWebPolicy: WebPolicy = {
  blockedChannels: new Set(),
  blockedChannelMessage: PC_ONLY_MESSAGE,
  isBlockedConfigKey: (key) =>
    key.startsWith("mobileWeb") || SERVER_LOCKED_CONFIG_KEYS.has(key),
  blockedConfigMessage: "서버에서는 바꿀 수 없는 설정입니다.",
};

/** set-config 요청이 그 정책에서 막힌 키를 쓰려는지 */
export function isBlockedConfigWrite(
  policy: WebPolicy,
  channel: string,
  args: unknown[],
): boolean {
  if (channel !== "set-config") return false;
  const key = configKeyOf(args);
  return typeof key === "string" && policy.isBlockedConfigKey(key);
}
