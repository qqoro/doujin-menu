/**
 * 이 화면이 파일을 가진 PC의 Electron 창이 아니라 웹 서버로 접속한 브라우저인지.
 * 기기 종류(폰/PC)와는 상관없다. Electron 창은 nodeIntegration으로 `window.require`가 있다.
 */
export const IS_REMOTE: boolean =
  typeof window !== "undefined" &&
  typeof (window as { require?: unknown }).require !== "function";

/**
 * 터치가 주 입력인 브라우저(휴대폰·태블릿)인지. 키보드와 마우스 호버가 없다고 본다.
 * 브라우저로 접속한 PC는 false이고, 터치스크린 노트북도 주 입력이 마우스라 false다.
 */
export const IS_TOUCH_BROWSER: boolean =
  IS_REMOTE && window.matchMedia?.("(pointer: coarse)").matches === true;

/**
 * 이 화면이 PC가 따로 없는 서버에 붙어 있는지. IS_REMOTE일 때만 true가 될 수 있다.
 * 폴더 선택 창을 띄울 PC가 없으므로 경로를 글자로 받고, 연결 코드 대신 비밀번호로 들어온다.
 * 앱이 뜨기 전에 loadRuntimeMode가 한 번 정한다.
 */
export let IS_SERVER = false;

/** 접속한 쪽이 서버인지 물어 IS_SERVER를 정한다. 묻지 못하면 PC 앱에 붙은 것으로 본다 */
export async function loadRuntimeMode(
  fetchFn: typeof fetch,
  remote: boolean = IS_REMOTE,
): Promise<void> {
  IS_SERVER = false;
  if (!remote) return;
  try {
    const res = await fetchFn("/api/mode");
    if (!res.ok) return;
    const body = (await res.json()) as { auth?: unknown } | null;
    IS_SERVER = body?.auth === "password";
  } catch {
    // 옛 버전의 PC 앱에는 이 주소가 없다
  }
}
