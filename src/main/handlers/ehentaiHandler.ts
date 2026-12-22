import { ipc, log } from "../platform/index.js";
import type { EhConnectionStatus, IpcChannels } from "../../types/ipc.js";
import type { EhClient } from "../services/ehentai/client.js";
import { parseEhCookie } from "../services/ehentai/cookies.js";
import { getEhWait, resumeEhNow } from "../services/ehentai/ehWait.js";
import { classifyEhResponse } from "../services/ehentai/errors.js";
import { fetchEhGalleryDto, fetchGdata } from "../services/ehentai/gdata.js";
import {
  getKnownEhGallery,
  rememberEhGallery,
} from "../services/ehentai/knownGalleries.js";
import { readEhLimits } from "../services/ehentai/limits.js";
import {
  getOriginalsPause,
  resumeOriginalsNow,
} from "../services/ehentai/originalsPause.js";
import { createMergedSearch } from "../services/ehentai/mergedSearch.js";
import {
  applyLanguage,
  createCachedLookup,
  fetchEhSearchPage,
  searchUnified,
  type UnifiedSearchDeps,
} from "../services/ehentai/search.js";
import {
  getEhClient,
  readIgneous,
  syncEhCookies,
} from "../services/ehentai/session.js";
import { isEhToken, rememberEhToken } from "../services/ehentai/tokens.js";
import { hitomi } from "../services/hitomi/client.js";
import { toGalleryDto } from "../services/hitomi/gallery.js";
import { store } from "./configHandler.js";

const EX_HOME = "https://exhentai.org/";

/** 리디렉션을 따라가지 않은 응답인지. 크롬 fetch는 opaqueredirect(상태 0)로 돌려줄 수 있다 */
const isRedirect = (response: Response): boolean =>
  response.type === "opaqueredirect" ||
  response.status === 0 ||
  (response.status >= 300 && response.status < 400);

export const checkEhConnection = async ({
  client,
  hasCookie,
  readIgneous,
}: {
  client: EhClient;
  hasCookie: boolean;
  readIgneous: () => Promise<string | null>;
}): Promise<EhConnectionStatus> => {
  if (!hasCookie) return "noCookie";

  try {
    const response = await client.request(EX_HOME, { redirect: "manual" });
    // 로그인 쿠키가 틀리면 EX가 e-hentai.org로 돌려보낸다
    if (isRedirect(response)) return "invalidCookie";

    const body = await response.text();
    const problem = classifyEhResponse(body, response.headers);
    if (problem && problem.kind !== "sadPanda") return "failed";

    if ((await readIgneous()) === "mystery") return "sadPanda";
    // 틀린 쿠키에도 빈 본문이 온다. mystery가 없으면 권한 문제라고 단정할 수 없다
    if (problem) return "invalidCookie";
    return body.includes('class="itg') ? "ok" : "failed";
  } catch (error) {
    log.error("[ehentai] 연결 확인 실패:", error);
    return "failed";
  }
};

const hasStoredCookie = () => !!store.get("ehentaiCookie");

/** 앱 시작 시 저장된 쿠키를 세션에 다시 맞춘다 */
export const restoreEhCookies = async (): Promise<void> => {
  const raw = store.get("ehentaiCookie");
  if (!raw) return;
  const parsed = parseEhCookie(raw);
  await syncEhCookies(parsed.ok ? parsed.cookies : null);
};

export const handleSetEhentaiCookie = async (raw: string) => {
  try {
    const trimmed = raw.trim();
    if (!trimmed) {
      store.set("ehentaiCookie", "");
      await syncEhCookies(null);
      return { success: true };
    }
    const parsed = parseEhCookie(trimmed);
    if (!parsed.ok) return { success: false, error: parsed.reason };

    store.set("ehentaiCookie", trimmed);
    // 앞 계정으로 받은 igneous=mystery가 남으면 새 쿠키로도 계속 막힐 수 있다
    await syncEhCookies(null);
    await syncEhCookies(parsed.cookies);
    return { success: true };
  } catch (error) {
    log.error("[ehentai] 쿠키 저장 실패:", error);
    return { success: false, error: (error as Error).message };
  }
};

/** 히토미에 같은 id가 있는지. 404든 네트워크 오류든 "없음"으로 보고 EX 카드로 보여 준다 */
const lookupHitomi = createCachedLookup(
  async (gid) => {
    try {
      return await toGalleryDto(await hitomi.galleries.retrieve(gid));
    } catch {
      return null;
    }
  },
  { ttlMs: 10 * 60 * 1000, max: 1000 },
);

const mergedSearch = createMergedSearch();

export const handleSearchUnified = async (
  params: IpcChannels["search-unified"]["request"],
): Promise<IpcChannels["search-unified"]["response"]> => {
  try {
    const client = getEhClient();
    const deps: UnifiedSearchDeps = {
      getHtml: (url) => client.getHtml(url),
      fetchGdata: (list) => fetchGdata(client, list),
      lookupHitomi,
      rememberToken: rememberEhToken,
      blacklist: store.get("downloaderBlacklistTags", []),
    };
    if (!params.includeHitomi) {
      return { success: true, data: await searchUnified(params, deps) };
    }

    const data = await mergedSearch.search(params, {
      fetchExPage: (cursor, seek) =>
        fetchEhSearchPage({ ...params, cursor, seek }, deps),
      fetchHitomiIds: async () => {
        // 다운로더 핸들러는 DB까지 끌고 온다. EX 핸들러만 쓰는 곳(테스트 포함)에서
        // 불러오지 않도록 쓸 때 가져온다
        const { handleSearchGalleries } =
          await import("./downloaderHandler.js");
        const result = await handleSearchGalleries({
          searchQuery: applyLanguage(params.language, params.query),
          start: 0,
          count: Number.MAX_SAFE_INTEGER,
        });
        if (!result.success) {
          throw new Error(result.error || "hitomi 검색에 실패했습니다.");
        }
        return result.data ?? [];
      },
      lookupHitomi,
    });
    return { success: true, data };
  } catch (error) {
    log.error("[ehentai] 통합 검색 실패:", error);
    return { success: false, error: (error as Error).message };
  }
};

export const handleGetEhentaiLimits = async (): Promise<
  IpcChannels["get-ehentai-limits"]["response"]
> => {
  try {
    return { success: true, data: await readEhLimits(getEhClient()) };
  } catch (error) {
    log.error("[ehentai] 한도 조회 실패:", error);
    return { success: false, error: (error as Error).message };
  }
};

export const handleRegisterEhentaiToken = ({
  gid,
  token,
}: IpcChannels["register-ehentai-token"]["request"]): IpcChannels["register-ehentai-token"]["response"] => {
  if (!Number.isInteger(gid) || gid <= 0 || !isEhToken(token)) {
    return {
      success: false,
      error: "ExHentai 갤러리 주소가 올바르지 않습니다.",
    };
  }
  rememberEhToken(gid, token);
  return { success: true };
};

export const handleGetEhentaiGallery = async ({
  gid,
  token,
}: IpcChannels["get-ehentai-gallery"]["request"]): Promise<
  IpcChannels["get-ehentai-gallery"]["response"]
> => {
  const registered = handleRegisterEhentaiToken({ gid, token });
  if (!registered.success) return registered;
  try {
    const known = getKnownEhGallery(gid);
    if (known && known.ehToken === token) return { success: true, data: known };
    const dto = await fetchEhGalleryDto(getEhClient(), gid, token);
    rememberEhGallery(dto);
    return { success: true, data: dto };
  } catch (error) {
    log.error(`[ehentai] 갤러리 ${gid} 정보 조회 실패:`, error);
    return { success: false, error: (error as Error).message };
  }
};

export function registerEhentaiHandlers() {
  ipc.handle("register-ehentai-token", (_event, params) =>
    handleRegisterEhentaiToken(params),
  );
  ipc.handle("get-ehentai-gallery", (_event, params) =>
    handleGetEhentaiGallery(params),
  );
  ipc.handle("search-unified", (_event, params) => handleSearchUnified(params));
  ipc.handle("get-ehentai-limits", () => handleGetEhentaiLimits());
  ipc.handle("get-ehentai-wait", () => ({
    success: true,
    data: getEhWait(),
  }));
  ipc.handle("resume-ehentai-now", () => {
    resumeEhNow();
    return { success: true };
  });
  ipc.handle("get-ehentai-originals-pause", () => ({
    success: true,
    data: getOriginalsPause(),
  }));
  ipc.handle("resume-ehentai-originals-now", () => {
    resumeOriginalsNow();
    return { success: true };
  });
  ipc.handle("set-ehentai-cookie", (_event, raw: string) =>
    handleSetEhentaiCookie(raw),
  );
  ipc.handle("get-ehentai-status", () => ({
    success: true,
    data: { hasCookie: hasStoredCookie() },
  }));
  ipc.handle("check-ehentai-connection", async () => {
    const status = await checkEhConnection({
      client: getEhClient(),
      hasCookie: hasStoredCookie(),
      readIgneous,
    });
    log.info(`[ehentai] 연결 확인 결과: ${status}`);
    return { success: true, data: status };
  });
}
