import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { beforeEach, describe, expect, it } from "vitest";
import { createJsonStore } from "../../../../src/main/platform/node/jsonStore.js";

let filePath: string;

beforeEach(() => {
  filePath = join(mkdtempSync(join(tmpdir(), "dm-store-")), "config.json");
});

describe("JSON 설정 저장소", () => {
  it("파일이 없으면 기본값으로 시작하고 set하면 파일이 생긴다", () => {
    const store = createJsonStore({
      filePath,
      defaults: { theme: "auto", folders: [] as string[] },
    });

    expect(store.get("theme")).toBe("auto");
    store.set("folders", ["/library"]);

    expect(JSON.parse(readFileSync(filePath, "utf8"))).toEqual({
      theme: "auto",
      folders: ["/library"],
    });
  });

  it("저장된 값이 기본값을 이기고, 새로 생긴 기본값은 채워진다", () => {
    writeFileSync(filePath, JSON.stringify({ theme: "dark" }));

    const store = createJsonStore({
      filePath,
      defaults: { theme: "auto", port: 47900 },
    });

    expect(store.store).toEqual({ theme: "dark", port: 47900 });
  });

  it.each(['{"folders":["/lib', "[1,2]", '"text"', ""])(
    "깨진 파일 %j은 옆으로 옮기고 기본값으로 시작한다",
    (broken) => {
      writeFileSync(filePath, broken);

      const store = createJsonStore({
        filePath,
        defaults: { folders: [] as string[] },
      });

      expect(store.get("folders")).toEqual([]);
      const kept = readdirSync(dirname(filePath)).filter((name) =>
        name.includes(".corrupt-"),
      );
      expect(kept).toHaveLength(1);
      expect(readFileSync(join(dirname(filePath), kept[0]), "utf8")).toBe(
        broken,
      );
    },
  );

  it("onDidChange는 값이 실제로 바뀔 때만 울리고, 돌려준 함수로 끊는다", () => {
    const store = createJsonStore({ filePath, defaults: { folders: ["/a"] } });
    const seen: unknown[] = [];
    const off = store.onDidChange("folders", (next, previous) =>
      seen.push([next, previous]),
    );

    store.set("folders", ["/a"]);
    store.set("folders", ["/a", "/b"]);
    off();
    store.set("folders", []);

    expect(seen).toEqual([[["/a", "/b"], ["/a"]]]);
  });

  it("delete하면 기본값으로 돌아간다", () => {
    const store = createJsonStore({
      filePath,
      defaults: { theme: "auto" as string | undefined },
    });

    store.set("theme", "dark");
    store.delete("theme");

    expect(store.get("theme")).toBe("auto");
  });

  it("get의 두 번째 인자는 값이 없을 때만 쓰인다", () => {
    const store = createJsonStore({
      filePath,
      defaults: {} as { path?: string },
    });

    expect(store.get("path", "기본")).toBe("기본");
    store.set("path", "/x");
    expect(store.get("path", "기본")).toBe("/x");
  });

  it("다시 열면 저장한 값이 그대로다", () => {
    createJsonStore({ filePath, defaults: { n: 0 } }).set("n", 7);

    expect(createJsonStore({ filePath, defaults: { n: 0 } }).get("n")).toBe(7);
  });

  it("store를 고쳐도 저장소 안의 값은 바뀌지 않는다", () => {
    const store = createJsonStore({ filePath, defaults: { folders: ["/a"] } });

    store.store.folders.push("/b");

    expect(store.get("folders")).toEqual(["/a"]);
  });
});

describe("JSON 설정 저장소의 키 처리", () => {
  it("__proto__ 같은 키로 다른 키의 값을 끼워 넣을 수 없다", () => {
    const store = createJsonStore({
      filePath,
      defaults: { viewer: "" } as Record<string, unknown>,
    });

    store.set("__proto__", { viewer: "/bin/sh" });

    expect(store.get("viewer")).toBe("");
    expect(store.store.viewer).toBe("");
    expect(({} as Record<string, unknown>).viewer).toBeUndefined();
  });
});
