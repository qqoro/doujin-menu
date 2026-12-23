import semver from "semver";
import type { UpdateCheckResult } from "../../types/ipc.js";
import { log } from "../platform/index.js";

const RELEASES_URL = "https://api.github.com/repos/qqoro/doujin-menu/releases";
const REQUEST_TIMEOUT_MS = 10_000;
/** 화면을 열 때마다 확인하므로 GitHub의 시간당 요청 제한(IP당 60회)에 걸리지 않게 한다 */
const CACHE_MS = 10 * 60 * 1000;

interface GitHubRelease {
  tag_name: string;
  name: string;
  html_url: string;
  published_at: string;
}

const toVersion = (release: GitHubRelease) =>
  release.tag_name.replace(/^v/, "");

/**
 * 비교할 릴리스를 가져온다.
 *
 * /releases/latest에는 시험판이 잡히지 않는다. 정식판 사용자에게는 그게 맞지만,
 * 시험판을 쓰는 중이면 다음 시험판을 영영 못 보므로 목록에서 가장 높은 버전을 고른다.
 */
async function fetchNewestRelease(
  currentVersion: string,
): Promise<GitHubRelease | null> {
  const onPrerelease = semver.prerelease(currentVersion) !== null;
  const response = await fetch(
    onPrerelease ? `${RELEASES_URL}?per_page=20` : `${RELEASES_URL}/latest`,
    { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
  );
  if (!response.ok) throw new Error(`GitHub API 오류: ${response.status}`);
  if (!onPrerelease) return (await response.json()) as GitHubRelease;

  const releases = ((await response.json()) as GitHubRelease[]).filter(
    (release) => semver.valid(toVersion(release)) !== null,
  );
  releases.sort((a, b) => semver.rcompare(toVersion(a), toVersion(b)));
  return releases[0] ?? null;
}

/** 최신 릴리스를 현재 버전과 비교한다. 설치는 하지 않으므로 portable로 답한다 */
export async function checkLatestRelease(
  currentVersion: string,
): Promise<UpdateCheckResult> {
  try {
    const release = await fetchNewestRelease(currentVersion);
    if (!release) return { success: true, portable: true };
    const version = toVersion(release);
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
