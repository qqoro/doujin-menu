import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import {
  createEhCookieJar,
  createFileCookieStorage,
  type StoredCookie,
} from "../../../../src/main/services/ehentai/cookieJar.js";

const memory = (initial: StoredCookie[] = []) => {
  let saved = initial;
  return {
    load: () => saved,
    save: vi.fn((cookies: StoredCookie[]) => {
      saved = cookies;
    }),
  };
};

const YEAR = 365 * 24 * 60 * 60 * 1000;

describe("EX 쿠키 저장소", () => {
  it("도메인 쿠키는 그 도메인과 하위 도메인에만 보낸다", () => {
    const jar = createEhCookieJar(memory(), () => 0);
    jar.set(".exhentai.org", "ipb_member_id", "1");

    expect(jar.getCookieString("https://exhentai.org/")).toBe(
      "ipb_member_id=1",
    );
    expect(jar.getCookieString("https://s.exhentai.org/api.php")).toBe(
      "ipb_member_id=1",
    );
    expect(jar.getCookieString("https://abc.hath.network/h/x")).toBe("");
    expect(jar.getCookieString("https://ehgt.org/t/x.jpg")).toBe("");
    expect(jar.getCookieString("https://notexhentai.org/")).toBe("");
    expect(jar.getCookieString("https://e-hentai.org/home.php")).toBe("");
  });

  it("여러 쿠키는 세미콜론으로 이어 보낸다", () => {
    const jar = createEhCookieJar(memory(), () => 0);
    jar.set(".exhentai.org", "ipb_member_id", "1");
    jar.set(".exhentai.org", "ipb_pass_hash", "h");

    expect(jar.getCookieString("https://exhentai.org/")).toBe(
      "ipb_member_id=1; ipb_pass_hash=h",
    );
  });

  it("Set-Cookie로 받은 igneous를 저장하고 다시 읽는다", () => {
    const storage = memory();
    const jar = createEhCookieJar(storage, () => 1000);

    jar.setCookie(
      "igneous=abc123; expires=Wed, 22-Dec-2027 00:00:00 GMT; Max-Age=31536000; path=/; domain=.exhentai.org",
      "https://exhentai.org/",
    );

    expect(jar.get("exhentai.org", "igneous")).toBe("abc123");
    expect(storage.save).toHaveBeenCalledWith([
      {
        name: "igneous",
        value: "abc123",
        domain: "exhentai.org",
        hostOnly: false,
        expires: 1000 + YEAR,
      },
    ]);
  });

  it("Max-Age가 없으면 Expires로 만료를 정한다", () => {
    const storage = memory();
    const jar = createEhCookieJar(storage, () => 0);

    jar.setCookie(
      "igneous=a; expires=Thu, 01 Jan 1970 00:01:00 GMT; domain=.exhentai.org",
      "https://exhentai.org/",
    );

    expect(storage.save.mock.calls[0][0][0].expires).toBe(60_000);
  });

  it("저장된 쿠키로 새 저장소를 만들면 그대로 나간다", () => {
    const storage = memory([
      {
        name: "igneous",
        value: "abc",
        domain: "exhentai.org",
        hostOnly: false,
        expires: 5000,
      },
    ]);

    expect(
      createEhCookieJar(storage, () => 0).getCookieString(
        "https://exhentai.org/",
      ),
    ).toBe("igneous=abc");
  });

  it("만료된 쿠키는 보내지 않는다", () => {
    const storage = memory([
      {
        name: "igneous",
        value: "abc",
        domain: "exhentai.org",
        hostOnly: false,
        expires: 5000,
      },
    ]);
    const jar = createEhCookieJar(storage, () => 5001);

    expect(jar.getCookieString("https://exhentai.org/")).toBe("");
    expect(jar.get("exhentai.org", "igneous")).toBeNull();
  });

  it("Max-Age=0은 기존 쿠키를 지운다", () => {
    const jar = createEhCookieJar(memory(), () => 0);
    jar.set(".exhentai.org", "igneous", "abc");

    jar.setCookie(
      "igneous=deleted; Max-Age=0; domain=.exhentai.org",
      "https://exhentai.org/",
    );

    expect(jar.get("exhentai.org", "igneous")).toBeNull();
  });

  it("Domain 없이 받은 쿠키는 그 호스트에만 보낸다", () => {
    const jar = createEhCookieJar(memory(), () => 0);

    jar.setCookie("sk=1; Max-Age=60", "https://exhentai.org/");

    expect(jar.getCookieString("https://exhentai.org/g/1/a/")).toBe("sk=1");
    expect(jar.getCookieString("https://s.exhentai.org/api.php")).toBe("");
  });

  it("응답 호스트가 속하지 않는 Domain은 버린다", () => {
    const jar = createEhCookieJar(memory(), () => 0);

    jar.setCookie(
      "ipb_member_id=9; Max-Age=60; domain=.exhentai.org",
      "https://abc.hath.network/",
    );

    expect(jar.getCookieString("https://exhentai.org/")).toBe("");
  });

  it("점이 없는 Domain(공개 접미사)은 버린다", () => {
    const jar = createEhCookieJar(memory(), () => 0);

    jar.setCookie(
      "igneous=planted; Max-Age=60; domain=org",
      "https://ehgt.org/",
    );
    jar.setCookie("a=1; Max-Age=60; domain=.org", "https://ehgt.org/");

    expect(jar.getCookieString("https://exhentai.org/")).toBe("");
    expect(jar.getCookieString("https://ehgt.org/")).toBe("");
  });

  it("저장이 실패해도 던지지 않고 값은 메모리에 남는다", () => {
    const failure = new Error("EPERM");
    const onSaveError = vi.fn();
    const jar = createEhCookieJar(
      {
        load: () => [],
        save: () => {
          throw failure;
        },
      },
      () => 0,
      onSaveError,
    );

    expect(() => jar.set(".exhentai.org", "ipb_member_id", "1")).not.toThrow();
    jar.set(".exhentai.org", "ipb_pass_hash", "h");

    expect(jar.getCookieString("https://exhentai.org/")).toBe(
      "ipb_member_id=1; ipb_pass_hash=h",
    );
    expect(onSaveError).toHaveBeenCalledWith(failure);
  });

  it("세션 쿠키는 보내지만 저장하지 않는다", () => {
    const storage = memory();
    const jar = createEhCookieJar(storage, () => 0);

    jar.setCookie("tmp=1; domain=.exhentai.org", "https://exhentai.org/");

    expect(jar.getCookieString("https://exhentai.org/")).toBe("tmp=1");
    expect(storage.save).not.toHaveBeenCalled();
  });

  it("값이 그대로면 다시 저장하지 않는다", () => {
    const storage = memory();
    const jar = createEhCookieJar(storage, () => 0);

    jar.set(".exhentai.org", "ipb_member_id", "1");
    jar.set(".exhentai.org", "ipb_member_id", "1");

    expect(storage.save).toHaveBeenCalledTimes(1);
  });

  it("값에 등호가 들어 있어도 통째로 읽는다", () => {
    const jar = createEhCookieJar(memory(), () => 0);

    jar.setCookie("k=a=b==; Max-Age=60", "https://exhentai.org/");

    expect(jar.get("exhentai.org", "k")).toBe("a=b==");
  });

  it("이름이 없는 줄과 주소가 아닌 값은 무시한다", () => {
    const jar = createEhCookieJar(memory(), () => 0);

    jar.setCookie("=novalue; Max-Age=60", "https://exhentai.org/");
    jar.setCookie("a=1; Max-Age=60", "not a url");

    expect(jar.getCookieString("https://exhentai.org/")).toBe("");
    expect(jar.getCookieString("not a url")).toBe("");
  });

  it("remove는 그 도메인의 그 이름만 지운다", () => {
    const jar = createEhCookieJar(memory(), () => 0);
    jar.set(".exhentai.org", "igneous", "a");
    jar.set(".e-hentai.org", "igneous", "b");

    jar.remove(".exhentai.org", "igneous");

    expect(jar.get("exhentai.org", "igneous")).toBeNull();
    expect(jar.get("e-hentai.org", "igneous")).toBe("b");
  });
});

describe("쿠키 파일 저장소", () => {
  it("없는 파일과 깨진 JSON은 빈 목록이다", () => {
    const dir = mkdtempSync(join(tmpdir(), "eh-jar-"));

    expect(createFileCookieStorage(join(dir, "none.json")).load()).toEqual([]);

    writeFileSync(join(dir, "broken.json"), '[{"name":"ign');
    expect(createFileCookieStorage(join(dir, "broken.json")).load()).toEqual(
      [],
    );

    writeFileSync(join(dir, "wrong.json"), '{"a":1}');
    expect(createFileCookieStorage(join(dir, "wrong.json")).load()).toEqual([]);
  });

  it("모양이 맞지 않는 항목은 걸러 낸다", () => {
    const file = join(mkdtempSync(join(tmpdir(), "eh-jar-")), "mixed.json");
    const good = {
      name: "igneous",
      value: "a",
      domain: "exhentai.org",
      hostOnly: false,
      expires: 9,
    };
    writeFileSync(file, JSON.stringify([good, { name: 1 }, null, "x"]));

    expect(createFileCookieStorage(file).load()).toEqual([good]);
  });

  it("저장한 것을 다시 읽는다", () => {
    const file = join(mkdtempSync(join(tmpdir(), "eh-jar-")), "cookies.json");
    const cookie = {
      name: "igneous",
      value: "a",
      domain: "exhentai.org",
      hostOnly: false,
      expires: 9,
    };

    createFileCookieStorage(file).save([cookie]);

    expect(createFileCookieStorage(file).load()).toEqual([cookie]);
  });

  it("폴더가 아직 없어도 저장한다", () => {
    const file = join(
      mkdtempSync(join(tmpdir(), "eh-jar-")),
      "nested",
      "cookies.json",
    );

    createFileCookieStorage(file).save([]);

    expect(createFileCookieStorage(file).load()).toEqual([]);
  });
});
