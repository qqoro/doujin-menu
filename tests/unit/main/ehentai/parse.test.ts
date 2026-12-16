import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  parseArchiverFunds,
  parseExchangeGp,
  parseGalleryPage,
  parseGalleryThumbs,
  parseHomeLimits,
  parseSearchPage,
  parseShowPageHtml,
  parseShowpageJson,
  unescapeHtml,
} from "../../../../src/main/services/ehentai/parse.js";

const fixture = (name: string) =>
  readFileSync(
    path.join(import.meta.dirname, "../../../fixtures/ehentai", name),
    "utf8",
  );

describe("parseSearchPage", () => {
  it("gid·토큰·다음 커서·건수 문구를 읽는다", () => {
    expect(parseSearchPage(fixture("search-page.html"))).toEqual({
      entries: [
        { gid: 4406752, token: "50f647a61c" },
        { gid: 4406720, token: "765852d380" },
      ],
      nextCursor: "4405376",
      totalText: "Found 110,794 results.",
    });
  });

  it("마지막 페이지는 커서가 null이다", () => {
    const html = '<script>var prevurl="x";\nvar nexturl="";</script>';
    expect(parseSearchPage(html).nextCursor).toBeNull();
  });

  it("대략 건수와 제외 문구가 붙어도 앞 문장만 읽는다", () => {
    const html =
      '<div class="searchtext"><p>Found about 55,000 results. Excluded 3 galleries from this page.</p></div>';
    expect(parseSearchPage(html).totalText).toBe("Found about 55,000 results.");
  });

  it("분류 필터를 건 검색의 하한 건수(1,000+)를 읽는다", () => {
    const html = '<div class="searchtext"><p>Found 1,000+ results. </p></div>';
    expect(parseSearchPage(html).totalText).toBe("Found 1,000+ results.");
  });

  it("같은 갤러리 링크가 여러 번 나와도 한 번만 센다", () => {
    const html =
      '<a href="https://exhentai.org/g/1/aaaaaaaaaa/">a</a><a href="https://exhentai.org/g/1/aaaaaaaaaa/">b</a><a href="https://exhentai.org/g/2/bbbbbbbbbb/">c</a>';
    expect(parseSearchPage(html).entries).toEqual([
      { gid: 1, token: "aaaaaaaaaa" },
      { gid: 2, token: "bbbbbbbbbb" },
    ]);
  });
});

describe("parseGalleryPage", () => {
  it("첫 장 주소·장 수·API 주소를 읽는다", () => {
    expect(parseGalleryPage(fixture("gallery-page.html"))).toEqual({
      firstPageUrl: "https://exhentai.org/s/54f151761f/4405626-1",
      pageCount: 15,
      apiUrl: "https://s.exhentai.org/api.php",
    });
  });

  it("첫 장 링크가 없으면 던진다", () => {
    expect(() => parseGalleryPage("<html></html>")).toThrow();
  });
});

describe("parseGalleryThumbs", () => {
  it("스프라이트 주소와 잘라 낼 칸을 읽는다", () => {
    const sprite =
      "https://praogxqcch.hath.network/c2/nv800gdhk0f8p01al3/4405626-0.webp";
    expect(parseGalleryThumbs(fixture("gallery-page.html"))).toEqual([
      { page: 1, spriteUrl: sprite, left: 0, top: 0, width: 200, height: 287 },
      {
        page: 2,
        spriteUrl: sprite,
        left: 200,
        top: 0,
        width: 200,
        height: 280,
      },
      {
        page: 3,
        spriteUrl: sprite,
        left: 400,
        top: 0,
        width: 200,
        height: 280,
      },
    ]);
  });

  it("작은 썸네일(100px)과 px 없는 세로 위치도 읽는다", () => {
    const html =
      '<div title="Page 21: a.jpg" style="width:100px;height:142px;background:transparent url(https://s.exhentai.org/t/ab/x-1.webp) -300px -10px no-repeat"></div>';
    expect(parseGalleryThumbs(html)).toEqual([
      {
        page: 21,
        spriteUrl: "https://s.exhentai.org/t/ab/x-1.webp",
        left: 300,
        top: 10,
        width: 100,
        height: 142,
      },
    ]);
  });

  it("썸네일이 없으면 빈 배열", () => {
    expect(parseGalleryThumbs("<html></html>")).toEqual([]);
  });
});

describe("parseShowPageHtml", () => {
  it("/s/ 페이지에서 이미지·nl·다음 장·원본·showkey를 읽는다", () => {
    expect(parseShowPageHtml(fixture("s-page.html"))).toEqual({
      imageUrl:
        "https://qsonixzjkchdxnlrsvup.hath.network/om/287356859/54f151761f4f6edecd2ea005a8bff201737c34d4-5245631-2004-2880-png/x/1920/04h6uautzs6z3k25n51/001.webp",
      nlKey: "L1R-499263",
      nextImgKey: "77ba757cd1",
      originalUrl: "https://exhentai.org/fullimg/4405626/1/mk1akrhap8f/001.png",
      showkey: "htpog8aap8f",
    });
  });
});

describe("parseShowpageJson", () => {
  it("i3·i6에서 같은 값을 읽는다", () => {
    expect(parseShowpageJson(JSON.parse(fixture("showpage.json")))).toEqual({
      imageUrl:
        "https://qsonixzjkchdxnlrsvup.hath.network/om/287356862/77ba757cd10ba07fde64c90d1ff76b0505933f2a-3189766-2059-2880-png/x/1920/cvg2irr3jaez1b25n51/002.webp",
      nlKey: "L1R-499263",
      nextImgKey: "3dac492d6f",
      originalUrl: "https://exhentai.org/fullimg/4405626/2/4kl2nswap8f/002.png",
    });
  });

  it("i3가 없으면 던진다", () => {
    expect(() => parseShowpageJson({ error: "x" })).toThrow();
  });
});

describe("parseHomeLimits", () => {
  it("제한이 없을 때 strong의 리셋 비용을 사용량으로 읽지 않는다", () => {
    expect(parseHomeLimits(fixture("home-limits.html"))).toEqual({
      basis: "ip",
      restricted: false,
      used: null,
      max: null,
      resetCost: 20000,
    });
  });

  it("숫자가 있으면 사용량과 한도를 읽는다", () => {
    const html =
      '<h2>Image Limits</h2><div class="homebox"><p>You are currently using account-based limits.</p><p>You are currently at <strong>1,234</strong> towards a limit of <strong>5,000</strong>.</p><p>Reset by spending <strong>30,000</strong> GP.</p></div><h2>Other</h2><p>9 towards a limit of 9</p>';
    expect(parseHomeLimits(html)).toEqual({
      basis: "account",
      restricted: true,
      used: 1234,
      max: 5000,
      resetCost: 30000,
    });
  });

  it("한도 상자가 없으면 모두 비운다", () => {
    expect(parseHomeLimits("<p>login</p>")).toEqual({
      basis: null,
      restricted: false,
      used: null,
      max: null,
      resetCost: null,
    });
  });
});

describe("GP", () => {
  it("아카이버 화면에서 정확한 GP와 크레딧을 읽는다", () => {
    expect(parseArchiverFunds(fixture("archiver-db.html"))).toEqual({
      gp: 12345,
      credits: 678,
    });
  });

  it("아카이버 잔액이 없으면 null", () => {
    expect(
      parseArchiverFunds("Download Cost: &nbsp; <strong>698 GP</strong>"),
    ).toBeNull();
  });

  it("거래소 화면에서는 크레딧이 아닌 kGP 줄을 읽는다", () => {
    expect(parseExchangeGp(fixture("exchange-gp.html"))).toBe("12345 kGP");
    expect(parseExchangeGp("<div>Available: 678 Credits</div>")).toBeNull();
  });
});

describe("unescapeHtml", () => {
  it("이름·10진·16진 엔티티를 푼다", () => {
    expect(unescapeHtml("A &amp; B &#039;C&#x27; &quot;D&quot; &lt;&gt;")).toBe(
      "A & B 'C' \"D\" <>",
    );
  });

  it("모르는 엔티티는 그대로 둔다", () => {
    expect(unescapeHtml("&unknown; x")).toBe("&unknown; x");
  });
});
