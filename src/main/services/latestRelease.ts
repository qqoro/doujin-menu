import semver from "semver";
import type { UpdateCheckResult } from "../../types/ipc.js";
import { log } from "../platform/index.js";

const LATEST_RELEASE_URL =
  "https://api.github.com/repos/qqoro/doujin-menu/releases/latest";
const REQUEST_TIMEOUT_MS = 10_000;
/** 화면을 열 때마다 확인하므로 GitHub의 시간당 요청 제한(IP당 60회)에 걸리지 않게 한다 */
const CACHE_MS = 10 * 60 * 1000;

interface GitHubRelease {
  tag_name: string;
  name: string;
  html_url: string;
  published_at: string;
}

/** 최신 릴리스를 현재 버전과 비교한다. 설치는 하지 않으므로 portable로 답한다 */
export async function checkLatestRelease(
  currentVersion: string,
): Promise<UpdateCheckResult> {
  try {
    const response = await fetch(LATEST_RELEASE_URL, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`GitHub API 오류: ${response.status}`);
    const release = (await response.json()) as GitHubRelease;
    const version = release.tag_name.replace(/^v/, "");
    log.info(`현재 버전: ${currentVersion}, 최신 버전: ${version}`);
    if (!semver.gt(version, currentVersion)) {
      return { success: true, portable: true };
    }
    return {
      success: true,
      portable: true,
      githubReleasesUrl: release.html_url,
      result: {
        updateAvailable: true,
        version,
        releaseName: release.name,
        releaseDate: release.published_at,
      },
    };
  } catch (error) {
    log.error("최신 릴리스 정보를 가져오지 못했습니다:", error);
    return {
      success: false,
      portable: true,
      error: "최신 릴리스 정보를 가져오지 못했습니다.",
    };
  }
}

/** 성공한 결과를 잠시 기억하고, 겹친 요청은 하나로 합친다 */
export function createReleaseChecker(
  currentVersion: string,
): () => Promise<UpdateCheckResult> {
  let cached: { at: number; result: UpdateCheckResult } | null = null;
  let running: Promise<UpdateCheckResult> | null = null;

  return () => {
    if (cached && Date.now() - cached.at < CACHE_MS) {
      return Promise.resolve(cached.result);
    }
    running ??= checkLatestRelease(currentVersion)
      .then((result) => {
        if (result.success) cached = { at: Date.now(), result };
        return result;
      })
      .finally(() => {
        running = null;
      });
    return running;
  };
}
