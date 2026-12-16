import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { createEhClient } from "../../../../src/main/services/ehentai/client.js";
import {
  buildEhInfoContent,
  fetchGdata,
  parseGdataResponse,
  toEhGalleryDto,
  toEhNameSource,
  toEhType,
} from "../../../../src/main/services/ehentai/gdata.js";
import {
  getEhToken,
  parseEhSourceKey,
  rememberEhToken,
  toEhSourceKey,
} from "../../../../src/main/services/ehentai/tokens.js";

const gdataJson = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, "../../../fixtures/ehentai/gdata.json"),
    "utf8",
  ),
);

const entries = parseGdataResponse(gdataJson);
const byGid = (gid: number) => entries.find((entry) => entry.gid === gid)!;

describe("toEhType", () => {
  it.each([
    ["Artist CG", "artistcg"],
    ["Non-H", "nonh"],
    ["Image Set", "imageset"],
    ["Doujinshi", "doujinshi"],
    ["Asian Porn", "asianporn"],
  ])("%s → %s", (category, type) => {
    expect(toEhType(category)).toBe(type);
  });
});

describe("toEhGalleryDto", () => {
  it("태그를 이름공간별로 나누고 EX 표시를 단다", () => {
    const dto = toEhGalleryDto(byGid(4405626));

    expect(dto).toEqual({
      id: 4405626,
      title: {
        display:
          "[HEKOHEKO PARADISE (ToughMan)] Uchiki? Uwatsuki Hatsujouki! (Blue Archive) [Korean]",
      },
      type: "doujinshi",
      languageName: { english: "korean", local: "한국어" },
      artists: ["tough man"],
      groups: ["hekoheko paradise"],
      series: ["blue archive"],
      characters: ["hibiki nekozuka", "sensei"],
      tags: [
        { type: "male", name: "sole male" },
        { type: "female", name: "halo" },
        { type: "female", name: "kemonomimi" },
        { type: "female", name: "sole female" },
      ],
      pageCount: 15,
      releaseDate: new Date(1797294361 * 1000),
      thumbnailUrl: "https://ehgt.org/w/02/873/56859-knsd0wat.webp",
      translations: [],
      relatedIds: [],
      source: "ehentai",
      ehToken: "8803d3c9ff",
    });
  });

  it("other·mixed 태그는 히토미처럼 tag 종류가 된다", () => {
    const dto = toEhGalleryDto(byGid(4406563));
    expect(dto.tags).toContainEqual({ type: "tag", name: "uncensored" });

    const mixed = toEhGalleryDto({
      ...byGid(4406563),
      tags: ["mixed:group"],
    });
    expect(mixed.tags).toEqual([{ type: "tag", name: "group" }]);
  });

  it("translated는 언어가 아니고, 언어 태그가 여럿이면 첫 번째를 쓴다", () => {
    expect(toEhGalleryDto(byGid(4405195)).languageName).toEqual({
      english: "korean",
      local: "한국어",
    });
    expect(
      toEhGalleryDto({ ...byGid(4405195), tags: ["language:translated"] })
        .languageName,
    ).toBeNull();
  });

  it("제목의 HTML 엔티티를 푼다", () => {
    const dto = toEhGalleryDto({
      ...byGid(4405626),
      title: "Tom &amp; Jerry&#039;s",
    });
    expect(dto.title.display).toBe("Tom & Jerry's");
  });
});

describe("parseGdataResponse", () => {
  it("오류 항목은 뺀다", () => {
    expect(
      parseGdataResponse({
        gmetadata: [
          { gid: 1, error: "Key missing, or incorrect key provided." },
        ],
      }),
    ).toEqual([]);
  });

  it("형식이 다르면 던진다", () => {
    expect(() => parseGdataResponse({})).toThrow();
  });
});

describe("info.txt와 폴더명 재료", () => {
  const dto = toEhGalleryDto(byGid(4405626));

  it("갤러리 넘버에 gid를 적고 성별 태그만 접두어를 붙인다", () => {
    const content = buildEhInfoContent(dto);
    expect(content).toContain("갤러리 넘버: 4405626");
    expect(content).toContain("타입: doujinshi");
    expect(content).toContain("언어: korean");
    expect(content).toContain(
      "태그: male:sole male, female:halo, female:kemonomimi, female:sole female",
    );
  });

  it("폴더명 재료는 히토미 쪽과 같은 모양이다", () => {
    expect(toEhNameSource(dto)).toEqual({
      id: 4405626,
      title: { display: dto.title.display },
      type: "doujinshi",
      languageName: { english: "korean" },
      artists: ["tough man"],
      groups: ["hekoheko paradise"],
      series: ["blue archive"],
      characters: ["hibiki nekozuka", "sensei"],
    });
  });
});

describe("fetchGdata", () => {
  it("25개씩 나눠 POST하고 순서대로 합친다", async () => {
    const bodies: { gidlist: [number, string][] }[] = [];
    const client = createEhClient({
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        bodies.push(body);
        return new Response(
          JSON.stringify({
            gmetadata: body.gidlist.map(([gid, token]: [number, string]) => ({
              ...byGid(4405626),
              gid,
              token,
            })),
          }),
        );
      },
      sleep: async () => undefined,
    });

    const list = Array.from({ length: 30 }, (_, index) => ({
      gid: index + 1,
      token: "0123456789",
    }));
    const result = await fetchGdata(client, list);

    expect(bodies.map((body) => body.gidlist.length)).toEqual([25, 5]);
    expect(result.map((entry) => entry.gid)).toEqual(
      list.map((item) => item.gid),
    );
  });
});

describe("tokens", () => {
  it("검색에서 본 토큰을 기억한다", () => {
    expect(getEhToken(999)).toBeNull();
    rememberEhToken(999, "abcdef0123");
    expect(getEhToken(999)).toBe("abcdef0123");
  });

  it("큐 키를 만들고 읽는다", () => {
    expect(toEhSourceKey(4405626, "8803d3c9ff")).toBe("4405626/8803d3c9ff");
    expect(parseEhSourceKey("4405626/8803d3c9ff")).toEqual({
      gid: 4405626,
      token: "8803d3c9ff",
    });
    expect(parseEhSourceKey("4405626")).toBeNull();
  });
});
