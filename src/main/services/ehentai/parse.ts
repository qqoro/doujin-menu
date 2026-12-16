/**
 * e-hentai HTML·JSON 응답에서 필요한 값만 뽑는다.
 *
 * 목록 레이아웃(Minimal/Compact/...)은 계정 설정이라 표 구조에 기대지 않고,
 * 링크·스크립트 변수·문장처럼 레이아웃과 무관한 부분만 읽는다.
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export const unescapeHtml = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] === "#") {
      const code =
        entity[1] === "x" || entity[1] === "X"
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? whole;
  });

const toNumber = (text: string): number => Number(text.replace(/,/g, ""));

const scriptVar = (html: string, name: string): string | null => {
  const match = html.match(new RegExp(`var\\s+${name}\\s*=\\s*"([^"]*)"`, "i"));
  return match ? match[1] : null;
};

// --- 검색 목록 ---

export interface EhSearchEntry {
  gid: number;
  token: string;
}

export interface EhSearchPage {
  entries: EhSearchEntry[];
  nextCursor: string | null;
  totalText: string | null;
}

export const parseSearchPage = (html: string): EhSearchPage => {
  const entries: EhSearchEntry[] = [];
  const seen = new Set<number>();
  for (const match of html.matchAll(/\/g\/(\d+)\/([0-9a-f]{10})\//g)) {
    const gid = Number(match[1]);
    if (seen.has(gid)) continue;
    seen.add(gid);
    entries.push({ gid, token: match[2] });
  }

  let nextCursor: string | null = null;
  const nextUrl = scriptVar(html, "nexturl");
  if (nextUrl) {
    try {
      nextCursor = new URL(unescapeHtml(nextUrl)).searchParams.get("next");
    } catch {
      nextCursor = null;
    }
  }

  const total = html.match(
    /<div class="searchtext">\s*<p>\s*(Found (?:about )?[\d,]+\+? results?\.)/,
  );

  return { entries, nextCursor, totalText: total ? total[1] : null };
};

// --- 갤러리 페이지 ---

export interface EhGalleryPage {
  firstPageUrl: string;
  pageCount: number;
  apiUrl: string | null;
}

export const parseGalleryPage = (html: string): EhGalleryPage => {
  const first = html.match(
    /https:\/\/[a-z.-]+\/s\/[0-9a-f]{10}\/\d+-1(?=["'])/,
  );
  if (!first) {
    throw new Error("갤러리 페이지에서 첫 장 주소를 찾지 못했습니다.");
  }
  const length = html.match(
    /<td class="gdt1">Length:<\/td>\s*<td class="gdt2">([\d,]+) pages?/,
  );
  if (!length) {
    throw new Error("갤러리 페이지에서 페이지 수를 찾지 못했습니다.");
  }
  const apiUrl = scriptVar(html, "api_url");

  return {
    firstPageUrl: first[0],
    pageCount: toNumber(length[1]),
    apiUrl: apiUrl || null,
  };
};

/** 갤러리 페이지 썸네일 한 칸. 여러 장을 이어 붙인 스프라이트에서 잘라 쓴다 */
export interface EhGalleryThumb {
  /** 1부터 */
  page: number;
  spriteUrl: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * 갤러리 페이지의 썸네일 칸들. 계정 설정에 따라 칸 크기(100·200px)가 다르지만
 * 둘 다 `background: url(스프라이트) -Xpx Y no-repeat`로 나온다
 */
export const parseGalleryThumbs = (html: string): EhGalleryThumb[] => {
  const thumbs: EhGalleryThumb[] = [];
  const cell = /title="Page (\d+)[^"]*"\s+style="([^"]*)"/g;
  for (const match of html.matchAll(cell)) {
    const style = match[2];
    const size = style.match(/width:\s*(\d+)px;\s*height:\s*(\d+)px/);
    const background = style.match(
      /url\(([^)]+)\)\s+(-?\d+)(?:px)?\s+(-?\d+)(?:px)?/,
    );
    if (!size || !background) continue;
    thumbs.push({
      page: Number(match[1]),
      spriteUrl: unescapeHtml(background[1].replace(/^['"]|['"]$/g, "")),
      left: Math.abs(Number(background[2])),
      top: Math.abs(Number(background[3])),
      width: Number(size[1]),
      height: Number(size[2]),
    });
  }
  return thumbs;
};

// --- 한 장 (/s/ 페이지와 showpage 응답) ---

export interface EhPageImage {
  imageUrl: string;
  /** 다른 이미지 서버로 다시 받을 때 붙이는 nl 값 */
  nlKey: string | null;
  /** 다음 장의 imgkey. 마지막 장이면 자기 자신을 가리킬 수 있다 */
  nextImgKey: string | null;
  /** "Download original" 링크 (/fullimg/...) */
  originalUrl: string | null;
  /** /s/ 페이지에만 있다. showpage 요청에 쓴다 */
  showkey?: string;
}

const readImageParts = (html: string): Omit<EhPageImage, "showkey"> => {
  const image = html.match(/<img id="img" src="([^"]+)"/);
  if (!image) throw new Error("이미지 주소를 찾지 못했습니다.");

  const nl = html.match(/nl\('([^']+)'\)/);
  const original = html.match(/href="(https:\/\/[^"]+\/fullimg\/[^"]+)"/);

  return {
    imageUrl: unescapeHtml(image[1]),
    nlKey: nl ? nl[1] : null,
    nextImgKey: null,
    originalUrl: original ? unescapeHtml(original[1]) : null,
  };
};

export const parseShowPageHtml = (html: string): EhPageImage => {
  const parts = readImageParts(html);
  const next = html.match(
    /<a id="next" onclick="return load_image\(\d+, '([0-9a-f]+)'\)/,
  );
  const showkey = scriptVar(html, "showkey");

  return {
    ...parts,
    nextImgKey: next ? next[1] : null,
    ...(showkey ? { showkey } : {}),
  };
};

export const parseShowpageJson = (json: unknown): EhPageImage => {
  const data = json as { i3?: unknown; i6?: unknown };
  if (typeof data?.i3 !== "string") {
    throw new Error("showpage 응답에 이미지가 없습니다.");
  }
  const i6 = typeof data.i6 === "string" ? data.i6 : "";
  const parts = readImageParts(`${data.i3}${i6}`);
  const next = data.i3.match(/load_image\(\d+, '([0-9a-f]+)'\)/);

  return { ...parts, nextImgKey: next ? next[1] : null };
};

// --- 이미지 한도 (home.php) ---

export interface EhHomeLimits {
  basis: "ip" | "account" | null;
  restricted: boolean;
  used: number | null;
  max: number | null;
  resetCost: number | null;
}

const toText = (html: string): string =>
  unescapeHtml(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/**
 * 제한이 없을 때는 `<strong>`이 리셋 비용 하나뿐이라, strong 순서로 읽으면
 * 그 값을 "사용량"으로 오독한다. 문장으로 읽는다.
 */
export const parseHomeLimits = (html: string): EhHomeLimits => {
  const start = html.indexOf("Image Limits");
  const empty: EhHomeLimits = {
    basis: null,
    restricted: false,
    used: null,
    max: null,
    resetCost: null,
  };
  if (start === -1) return empty;

  const nextHeading = html.indexOf("<h2", start);
  const text = toText(
    html.slice(start, nextHeading === -1 ? undefined : nextHeading),
  );

  const basisMatch = text.match(/currently using (IP|account)-based limits/i);
  const basis = basisMatch
    ? basisMatch[1].toLowerCase() === "ip"
      ? "ip"
      : "account"
    : null;

  const usage = text.match(/([\d,]+)\s*towards a limit of\s*([\d,]+)/i);
  const reset = text.match(/spending\s*([\d,]+)\s*GP/i);
  const unrestricted = /No restrictions are currently in effect/i.test(text);

  return {
    basis,
    restricted: !unrestricted && (usage !== null || basis !== null),
    used: usage ? toNumber(usage[1]) : null,
    max: usage ? toNumber(usage[2]) : null,
    resetCost: reset ? toNumber(reset[1]) : null,
  };
};

// --- GP ---

/** e-hentai.org/archiver.php의 `#db`. 정확한 GP를 주는 유일한 곳이다 */
export const parseArchiverFunds = (
  html: string,
): { gp: number; credits: number } | null => {
  const match = html.match(
    /Current Funds:<\/p>\s*<p>\s*([\d,]+)\s*GP[\s\S]*?([\d,]+)\s*Credits/,
  );
  return match ? { gp: toNumber(match[1]), credits: toNumber(match[2]) } : null;
};

/** exchange.php?t=gp는 kGP 단위로만 보여 준다. 표시용 근사값이다 */
export const parseExchangeGp = (html: string): string | null => {
  const match = html.match(/Available:\s*([\d,]+)\s*kGP/);
  return match ? `${match[1]} kGP` : null;
};
