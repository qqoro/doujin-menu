// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, type App } from "vue";

const requestPairing = vi.fn();

vi.mock("@/api", () => ({ WEB_CLIENT_ID: "client-1" }));
vi.mock("@/lib/pairing", () => ({
  requestPairing: (...args: unknown[]) => requestPairing(...args),
}));

let app: App | null = null;
let host: HTMLElement | null = null;

const mount = async (isServer: boolean) => {
  vi.resetModules();
  vi.doMock("@/lib/runtime", () => ({ IS_REMOTE: true, IS_SERVER: isServer }));
  const { default: PairingScreen } =
    await import("../../../src/renderer/components/pages/PairingScreen.vue");
  host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp(PairingScreen);
  app.mount(host);
  await nextTick();
  return {
    input: host.querySelector("input") as HTMLInputElement,
    button: host.querySelector("button[type=submit]") as HTMLButtonElement,
    form: host.querySelector("form") as HTMLFormElement,
    text: () => host!.textContent ?? "",
  };
};

const type = async (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input"));
  await nextTick();
  await nextTick();
};

const flush = async () => {
  await Promise.resolve();
  await nextTick();
  await nextTick();
};

// 컴포넌트를 처음 변환하는 시간이 첫 테스트의 제한 시간에 들어가지 않게 한다
beforeAll(async () => {
  await import("../../../src/renderer/components/pages/PairingScreen.vue");
}, 30_000);

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  requestPairing.mockReset();
});

describe("접속 화면", () => {
  it("서버에서는 비밀번호 입력칸을 보여 주고 값을 자르지 않는다", async () => {
    const screen = await mount(true);

    expect(screen.input.type).toBe("password");
    expect(screen.input.getAttribute("autocomplete")).toBe("current-password");
    expect(screen.text()).toContain("서버에 로그인");
    expect(screen.text()).not.toContain("PC");

    await type(screen.input, "abc 123!@#한글");

    expect(screen.input.value).toBe("abc 123!@#한글");
  });

  it("서버에서는 여섯 글자를 쳐도 스스로 제출하지 않는다", async () => {
    const screen = await mount(true);

    await type(screen.input, "123456");
    await flush();

    expect(requestPairing).not.toHaveBeenCalled();
    expect(screen.button.disabled).toBe(false);
  });

  it("서버에서 빈 값으로는 로그인 버튼이 눌리지 않는다", async () => {
    const screen = await mount(true);

    expect(screen.button.disabled).toBe(true);
  });

  it("서버에서 틀리면 문구를 보여 주고 입력을 지우지 않는다", async () => {
    requestPairing.mockResolvedValue({
      ok: false,
      message: "비밀번호가 맞지 않습니다.",
    });
    const screen = await mount(true);
    await type(screen.input, "wrong password");

    screen.form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();

    expect(requestPairing).toHaveBeenCalledWith(
      expect.any(Function),
      "client-1",
      "wrong password",
    );
    expect(screen.text()).toContain("비밀번호가 맞지 않습니다.");
    expect(screen.input.value).toBe("wrong password");
  });

  it("PC 앱에 붙었을 때는 숫자 여섯 자리만 받고 다 치면 제출한다", async () => {
    requestPairing.mockResolvedValue({
      ok: false,
      message: "코드가 맞지 않습니다.",
    });
    const screen = await mount(false);

    expect(screen.input.type).not.toBe("password");
    expect(screen.text()).toContain("PC와 연결");

    await type(screen.input, "12ab34");
    expect(screen.input.value).toBe("1234");
    expect(requestPairing).not.toHaveBeenCalled();

    await type(screen.input, "123456");
    await flush();

    expect(requestPairing).toHaveBeenCalledWith(
      expect.any(Function),
      "client-1",
      "123456",
    );
    expect(screen.input.value).toBe("");
  });
});
