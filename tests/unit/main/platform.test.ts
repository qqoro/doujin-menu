import { describe, expect, it, vi } from "vitest";
import { installTestPlatform } from "../../../src/main/platform/test-utils.js";

describe("platform", () => {
  it("설치 전에 platform()을 부르면 고칠 곳을 말하는 오류가 난다", async () => {
    vi.resetModules();
    const { platform } = await import("../../../src/main/platform/index.js");
    expect(() => platform()).toThrow(/진입점의 첫 import/);
  });

  it("log와 ipc는 나중에 설치된 구현으로 넘긴다", async () => {
    vi.resetModules();
    const mod = await import("../../../src/main/platform/index.js");
    const utils = await import("../../../src/main/platform/test-utils.js");
    const test = utils.installTestPlatform();
    const listener = () => 1;
    mod.ipc.handle("x", listener);
    expect(test.handlers.get("x")).toBe(listener);
    expect(() => mod.log.info("기록")).not.toThrow();
  });

  it("창으로 보낸 것은 sent에 남는다", () => {
    const test = installTestPlatform();
    for (const target of test.windows()) target.send("books-updated", 1);
    expect(test.sent).toEqual([{ channel: "books-updated", args: [1] }]);
  });

  it("trashItem은 지운 경로를 기록한다", async () => {
    const test = installTestPlatform();
    await test.trashItem("D:\\a.cbz");
    expect(test.trashed).toEqual(["D:\\a.cbz"]);
  });

  it("넘긴 값이 기본 구현을 덮는다", () => {
    const test = installTestPlatform({
      paths: {
        userData: "U",
        temp: "T",
        logs: "L",
        logFile: "F",
        migrations: "M",
      },
    });
    expect(test.paths.userData).toBe("U");
    expect(test.kind).toBe("node");
  });
});

describe("테스트용 메모리 저장소", () => {
  it("기본값, set, delete, onDidChange와 구독 해제", () => {
    const store = installTestPlatform().createStore({
      defaults: { a: 1 as number | undefined, list: [] as string[] },
    });
    expect(store.get("a")).toBe(1);
    const seen: unknown[] = [];
    const off = store.onDidChange("a", (next, prev) => seen.push([next, prev]));
    store.set("a", 2);
    store.delete("a");
    off();
    store.set("a", 3);
    expect(seen).toEqual([
      [2, 1],
      [undefined, 2],
    ]);
    expect(store.get("a", 9)).toBe(3);
    expect(store.store).toEqual({ a: 3, list: [] });
  });

  it("값이 없으면 get의 두 번째 인자를 돌려준다", () => {
    const store = installTestPlatform().createStore({
      defaults: {} as { name?: string },
    });
    expect(store.get("name", "기본")).toBe("기본");
  });

  it("같은 값을 다시 넣으면 onDidChange가 울리지 않는다", () => {
    const store = installTestPlatform().createStore({ defaults: { a: 1 } });
    const callback = vi.fn();
    store.onDidChange("a", callback);
    store.set("a", 1);
    expect(callback).not.toHaveBeenCalled();
  });
});
