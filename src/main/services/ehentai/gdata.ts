/**
 * e-hentai gdata API 응답을 앱이 쓰는 모양으로 바꾼다.
 *
 * 숫자처럼 보이는 posted·filecount가 문자열로 오고, 태그는 "ns:이름"(띄어쓰기) 형태다.
 */
import type { GalleryDto } from "../../../types/ipc.js";
import { formatInfoContent } from "../../parsers/infoTxtFormat.js";
import type { DownloadNameSource } from "../../utils/index.js";
import type { EhClient } from "./client.js";
import { unescapeHtml } from "./parse.js";

// 문서상 주소인 api.e-hentai.org는 일부 회선에서 TCP가 끊기고 QUIC도 지원하지 않는다
export const EH_API_URL = "https://s.exhentai.org/api.php";

/** gdata 한 번에 넣을 수 있는 최대 갤러리 수 */
export const GDATA_BATCH_LIMIT = 25;

export interface EhGdataEntry {
  gid: number;
  token: string;
  title: string;
  title_jpn?: string;
  category: string;
  thumb: string;
  posted: string;
  filecount: string;
  tags: string[];
  expunged?: boolean;
}

/** 언어 이름이 아니라 번역·개작 여부를 나타내는 language 태그 */
const NON_LANGUAGE_TAGS = new Set(["translated", "rewrite", "speechless"]);

/** 히토미 카드와 같은 언어 표기(hitomi의 localName)를 쓰도록 맞춘다 */
const LANGUAGE_LOCAL_NAMES: Record<string, string> = {
  korean: "한국어",
  japanese: "日本語",
  english: "English",
  chinese: "中文",
};

const splitTag = (raw: string): { namespace: string; name: string } => {
  const colonIndex = raw.indexOf(":");
  return colonIndex === -1
    ? { namespace: "other", name: raw }
    : { namespace: raw.slice(0, colonIndex), name: raw.slice(colonIndex + 1) };
};

/** "Artist CG" → "artistcg", "Non-H" → "nonh" */
export const toEhType = (category: string): string =>
  category.toLowerCase().replace(/[^a-z0-9]/g, "");

export const parseGdataResponse = (json: unknown): EhGdataEntry[] => {
  const list = (json as { gmetadata?: unknown })?.gmetadata;
  if (!Array.isArray(list)) {
    throw new Error("gdata 응답 형식이 올바르지 않습니다.");
  }
  return list.filter(
    (entry): entry is EhGdataEntry =>
      typeof entry === "object" &&
      entry !== null &&
      !("error" in entry) &&
      typeof (entry as EhGdataEntry).gid === "number",
  );
};

export const toEhGalleryDto = (entry: EhGdataEntry): GalleryDto => {
  const artists: string[] = [];
  const groups: string[] = [];
  const series: string[] = [];
  const characters: string[] = [];
  const tags: { type: string; name: string }[] = [];
  let language: string | null = null;

  for (const raw of entry.tags ?? []) {
    const { namespace, name } = splitTag(raw);
    switch (namespace) {
      case "language":
        if (!language && !NON_LANGUAGE_TAGS.has(name)) language = name;
        break;
      case "artist":
        artists.push(name);
        break;
      case "group":
        groups.push(name);
        break;
      case "parody":
        series.push(name);
        break;
      case "character":
        characters.push(name);
        break;
      case "female":
      case "male":
        tags.push({ type: namespace, name });
        break;
      case "other":
      case "mixed":
        // 히토미에는 성별 없는 태그가 "tag" 하나뿐이다
        tags.push({ type: "tag", name });
        break;
    }
  }

  return {
    id: entry.gid,
    title: { display: unescapeHtml(entry.title) },
    type: toEhType(entry.category),
    languageName: language
      ? { english: language, local: LANGUAGE_LOCAL_NAMES[language] ?? "" }
      : null,
    artists,
    groups,
    series,
    characters,
    tags,
    pageCount: Number(entry.filecount),
    releaseDate: new Date(Number(entry.posted) * 1000),
    thumbnailUrl: entry.thumb,
    translations: [],
    relatedIds: [],
    source: "ehentai",
    ehToken: entry.token,
  };
};

/** 폴더명 패턴에 넘길 재료. 히토미 쪽 toDownloadNameSource와 같은 모양이다 */
export const toEhNameSource = (dto: GalleryDto): DownloadNameSource => ({
  id: dto.id,
  title: { display: dto.title.display },
  type: dto.type,
  languageName: dto.languageName ? { english: dto.languageName.english } : null,
  artists: dto.artists,
  groups: dto.groups,
  series: dto.series,
  characters: dto.characters,
});

/** `갤러리 넘버`에 gid를 적어 보유중 표시와 중복 탐지가 히토미 책과 똑같이 동작한다 */
export const buildEhInfoContent = (dto: GalleryDto): string =>
  formatInfoContent({
    hitomi_id: String(dto.id),
    title: dto.title.display,
    artists: dto.artists,
    groups: dto.groups,
    type: dto.type || null,
    series: dto.series,
    characters: dto.characters,
    tags: dto.tags.map((tag) =>
      tag.type === "male" || tag.type === "female"
        ? `${tag.type}:${tag.name}`
        : tag.name,
    ),
    language: dto.languageName?.english || null,
  });

/** gdata를 한 번 요청한다. 25개를 넘기면 나눠서 순서대로 보낸다 */
export const fetchGdata = async (
  client: EhClient,
  list: { gid: number; token: string }[],
): Promise<EhGdataEntry[]> => {
  const results: EhGdataEntry[] = [];
  for (let start = 0; start < list.length; start += GDATA_BATCH_LIMIT) {
    const batch = list.slice(start, start + GDATA_BATCH_LIMIT);
    const response = await client.request(EH_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        method: "gdata",
        gidlist: batch.map(({ gid, token }) => [gid, token]),
        namespace: 1,
      }),
    });
    if (!response.ok) {
      throw new Error(`gdata 요청 실패 (${response.status})`);
    }
    results.push(...parseGdataResponse(JSON.parse(await response.text())));
  }
  return results;
};

/** 갤러리 하나의 DTO. 없으면 던진다 */
export const fetchEhGalleryDto = async (
  client: EhClient,
  gid: number,
  token: string,
): Promise<GalleryDto> => {
  const [entry] = await fetchGdata(client, [{ gid, token }]);
  if (!entry) throw new Error(`ExHentai 갤러리 정보를 찾지 못했습니다: ${gid}`);
  return toEhGalleryDto(entry);
};
