/**
 * 다운로드 큐의 EX 항목 하나를 받는다.
 *
 * 갤러리 정보(gdata) → 폴더 경로 → 갤러리 페이지(첫 장·장 수) → 장별 주소를 늦게 풀며
 * 공용 루프로 받기 → info.txt → 압축·스캔. 한도·차단에 걸리면 EX 쉬는 중으로 들어가고
 * 항목은 진행률을 지닌 채 대기로 돌아간다.
 */
import fs from "fs/promises";
import path from "path";
import type { GalleryDto } from "../../../types/ipc.js";
import { store as configStore } from "../../handlers/configHandler.js";
import { log as console } from "../../platform/index.js";
import { broadcast } from "../../utils/broadcast.js";
import { buildGalleryDownloadPath } from "../../utils/index.js";
import { finalizeDownload } from "../download/finalize.js";
import {
  defaultRetryDelay,
  downloadImages,
} from "../download/imageDownloader.js";
import { createQueueProgressReporter } from "../download/queueProgress.js";
import { EH_DEFAULT_WAIT_MS, enterEhWait } from "./ehWait.js";
import { EhError, type EhProblem } from "./errors.js";
import {
  buildEhInfoContent,
  fetchEhGalleryDto,
  toEhNameSource,
} from "./gdata.js";
import {
  createEhImageFetcher,
  toEhPageUrls,
  type EhImageFetcherDeps,
} from "./imageFetcher.js";
import { readExactGp } from "./limits.js";
import { requestOriginalRedirect } from "./originalFetch.js";
import { resolveOriginalsMode } from "./originals.js";
import { getOriginalsPause, pauseOriginals } from "./originalsPause.js";
import { galleryUrl } from "./hosts.js";
import { createEhPageResolver, createEhResolverDeps } from "./pages.js";
import { parseGalleryPage } from "./parse.js";
import { getEhClient, getEhSession } from "./session.js";

export const EH_COOKIE_EXPIRED_MESSAGE = "ExHentai 쿠키를 다시 넣어 주세요";

export interface EhDownloadResult {
  success: boolean;
  error?: string;
  paused?: boolean;
  /** EX 쉬는 중에 들어갔다. 항목은 대기로 되돌린다 */
  waiting?: boolean;
  /** 쿠키 만료·GP 부족처럼 다른 EX 항목도 똑같이 막힐 문제다. 남은 EX 항목도 멈춘다 */
  stopAllEh?: boolean;
}

export { galleryUrl };

/** 경로 계산은 다운로드와 큐 삭제가 반드시 같은 결과를 내야 해서 한 곳에 둔다 */
export const buildEhDownloadPath = (
  downloadPath: string,
  dto: GalleryDto,
): string =>
  buildGalleryDownloadPath(
    downloadPath,
    toEhNameSource(dto),
    configStore.get("downloadPattern", "[%artist%] %title% (%id%)"),
    { capitalizeNames: configStore.get("capitalizeNames", false) },
  );

/** 멈출 문제를 큐 결과로 바꾸고, 한도·차단이면 EX 쉬는 중으로 들어간다 */
const handleProblem = (problem: EhProblem): EhDownloadResult => {
  switch (problem.kind) {
    case "limit":
      enterEhWait("limit", EH_DEFAULT_WAIT_MS);
      return { success: false, waiting: true };
    case "banned":
      enterEhWait("banned", problem.durationMs ?? EH_DEFAULT_WAIT_MS);
      return { success: false, waiting: true };
    case "sadPanda":
      return {
        success: false,
        error: EH_COOKIE_EXPIRED_MESSAGE,
        stopAllEh: true,
      };
    // GP는 계정에 걸려 있어 다음 항목도 똑같이 막힌다
    case "needGp":
      return {
        success: false,
        error: new EhError(problem).message,
        stopAllEh: true,
      };
    case "originalDenied":
      return { success: false, error: new EhError(problem).message };
  }
};

export const downloadEhGallery = async ({
  gid,
  token,
  downloadPath,
  queueId,
  shouldCancel,
}: {
  gid: number;
  token: string;
  downloadPath: string;
  queueId?: number;
  shouldCancel?: () => boolean;
}): Promise<EhDownloadResult> => {
  const client = getEhClient();
  let fetcher: ReturnType<typeof createEhImageFetcher> | null = null;

  try {
    broadcast("download-progress", { galleryId: gid, status: "starting" });

    const dto = await fetchEhGalleryDto(client, gid, token);
    const targetDir = buildEhDownloadPath(downloadPath, dto);
    await fs.mkdir(targetDir, { recursive: true });

    const gallery = parseGalleryPage(
      await client.getHtml(galleryUrl(gid, token)),
    );

    if (queueId) {
      const db = (await import("../../db/index.js")).default;
      await db("DownloadQueue")
        .where("id", queueId)
        .update({ total_files: gallery.pageCount });
    }

    const postedMs = dto.releaseDate.getTime();
    const now = Date.now();
    const mode = resolveOriginalsMode({
      configured: configStore.get("ehentaiOriginalsMode", "free"),
      postedMs,
      now,
      paused: getOriginalsPause(now).until !== null,
    });
    // free 모드는 GP를 못 읽으면 원본을 받지 않는다
    const gpBefore =
      mode === "free" ? await readExactGp(client, gid, token) : null;

    const deps: EhImageFetcherDeps = {
      client,
      resolver: createEhPageResolver({
        gid,
        gallery,
        deps: createEhResolverDeps(client),
      }),
      fetchOriginalRedirect: async (url) => {
        await client.pace();
        return requestOriginalRedirect(url, getEhSession());
      },
      readGp: () => readExactGp(client, gid, token),
      pauseOriginals: () => {
        console.warn(`[ehentai] 원본 받기 중 GP가 줄어 원본을 쉽니다: ${gid}`);
        pauseOriginals();
      },
    };
    const activeFetcher = createEhImageFetcher({
      deps,
      postedMs,
      mode,
      gpBefore,
    });
    fetcher = activeFetcher;

    const pageUrls = toEhPageUrls(gallery.pageCount);
    const reportQueueProgress = createQueueProgressReporter(queueId);

    const result = await downloadImages({
      urls: pageUrls,
      targetDir,
      fetchImpl: (input) => activeFetcher.fetch(String(input)),
      shouldCancel: () =>
        activeFetcher.problem !== null || (shouldCancel?.() ?? false),
      retryDelay: (attempt) =>
        activeFetcher.problem ? 0 : defaultRetryDelay(attempt),
      // 실패한 장은 fetcher가 다음 시도에 nl로 다시 푼다. 목록 자체는 그대로다
      refreshUrls: async () => pageUrls,
      onProgress: async (downloaded, total) => {
        broadcast("download-progress", {
          galleryId: gid,
          status: "progress",
          progress: Math.round((downloaded / total) * 100),
        });
        await reportQueueProgress(downloaded, total);
      },
    });

    if (activeFetcher.problem) return handleProblem(activeFetcher.problem);

    if (result.cancelled) {
      return {
        success: false,
        error: "다운로드가 일시정지되었습니다.",
        paused: true,
      };
    }

    if (configStore.get("createInfoTxtFile", true)) {
      await fs.writeFile(
        path.join(targetDir, "info.txt"),
        buildEhInfoContent(dto),
      );
    }

    await finalizeDownload(targetDir);

    broadcast("download-progress", { galleryId: gid, status: "completed" });
    return { success: true };
  } catch (error) {
    const problem =
      fetcher?.problem ?? (error instanceof EhError ? error.problem : null);
    if (problem) return handleProblem(problem);

    const message = error instanceof Error ? error.message : String(error);
    console.error(`[ehentai] 갤러리 ${gid} 다운로드 실패:`, error);
    broadcast("download-progress", {
      galleryId: gid,
      status: "failed",
      error: message,
    });
    return { success: false, error: message };
  }
};
