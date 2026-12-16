import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { createEhClient } from "../../../../src/main/services/ehentai/client.js";
import {
  readEhLimits,
  readExactGp,
} from "../../../../src/main/services/ehentai/limits.js";

const fixture = (name: string) =>
  readFileSync(
    path.join(import.meta.dirname, "../../../fixtures/ehentai", name),
    "utf8",
  );

const clientServing = (pages: Record<string, string | Error>) => {
  const requested: { url: string; method: string }[] = [];
  const client = createEhClient({
    fetch: async (url, init) => {
      requested.push({ url, method: init?.method ?? "GET" });
      const page = Object.entries(pages).find(([key]) => url.includes(key));
      if (!page) throw new Error(`예상하지 못한 요청: ${url}`);
      if (page[1] instanceof Error) throw page[1];
      return new Response(page[1], {
        headers: { "Cache-Control": "private" },
      });
    },
    sleep: async () => undefined,
  });
  return { client, requested };
};

describe("readEhLimits", () => {
  it("home.php와 exchange.php를 GET으로만 읽어 합친다", async () => {
    const { client, requested } = clientServing({
      "home.php": fixture("home-limits.html"),
      "exchange.php": fixture("exchange-gp.html"),
    });

    expect(await readEhLimits(client)).toEqual({
      basis: "ip",
      restricted: false,
      used: null,
      max: null,
      resetCost: 20000,
      gpText: "12345 kGP",
    });
    expect(requested.every((request) => request.method === "GET")).toBe(true);
  });

  it("GP를 못 읽어도 한도는 돌려준다", async () => {
    const { client } = clientServing({
      "home.php": fixture("home-limits.html"),
      "exchange.php": new Error("reset"),
    });

    expect((await readEhLimits(client)).gpText).toBeNull();
  });
});

describe("readExactGp", () => {
  it("e-hentai.org 아카이버 화면에서 GP를 읽는다", async () => {
    const { client, requested } = clientServing({
      "archiver.php": fixture("archiver-db.html"),
    });

    expect(await readExactGp(client, 4405626, "8803d3c9ff")).toBe(12345);
    expect(requested[0].url).toBe(
      "https://e-hentai.org/archiver.php?gid=4405626&token=8803d3c9ff",
    );
  });

  it("실패하면 null", async () => {
    const { client } = clientServing({ "archiver.php": new Error("reset") });
    expect(await readExactGp(client, 1, "0123456789")).toBeNull();
  });
});
