/**
 * 이미지 한도와 GP 읽기. 읽기만 하고 home.php 등에 아무것도 POST하지 않는다.
 *
 * e-hentai.org는 TCP가 끊겨서 transport.ts가 HTTP/3를 강제해 보낸다.
 */
import type { EhLimits } from "../../../types/ipc.js";
import type { EhClient } from "./client.js";
import {
  parseArchiverFunds,
  parseExchangeGp,
  parseHomeLimits,
} from "./parse.js";

const HOME_URL = "https://e-hentai.org/home.php";
const EXCHANGE_URL = "https://e-hentai.org/exchange.php?t=gp";

export const readEhLimits = async (client: EhClient): Promise<EhLimits> => {
  const home = parseHomeLimits(await client.getHtml(HOME_URL));

  const gpText = await client
    .getHtml(EXCHANGE_URL)
    .then(parseExchangeGp)
    .catch(() => null);

  return { ...home, gpText };
};

/**
 * 정확한 GP 잔액. e-hentai.org 쪽 아카이버 화면에만 나온다(exhentai.org 쪽은 비용만 보인다).
 * 못 읽으면 null. 원본 받기는 null이면 하지 않는다
 */
export const readExactGp = async (
  client: EhClient,
  gid: number,
  token: string,
): Promise<number | null> => {
  try {
    const html = await client.getHtml(
      `https://e-hentai.org/archiver.php?gid=${gid}&token=${token}`,
    );
    return parseArchiverFunds(html)?.gp ?? null;
  } catch {
    return null;
  }
};
