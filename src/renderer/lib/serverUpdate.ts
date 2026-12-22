import { ipcRenderer, openExternalLink } from "@/api";
import { toast } from "vue-sonner";

export const SERVER_UPDATE_COMMAND =
  "docker compose pull && docker compose up -d";
const SEEN_KEY = "serverUpdateSeenVersion";

/** 서버의 새 버전을 알린다. 한 번 닫은 버전은 이 브라우저에서 다시 띄우지 않는다 */
export async function notifyServerUpdate(): Promise<void> {
  // 확인 실패는 설정의 "업데이트 확인"에서만 보여 준다
  const check = await ipcRenderer.invoke("check-for-updates").catch(() => null);
  const version = check?.result?.version;
  if (!version || localStorage.getItem(SEEN_KEY) === version) return;

  const markSeen = () => localStorage.setItem(SEEN_KEY, version);
  toast.info("새 버전이 나왔습니다", {
    id: "update-available",
    description: `v${version}`,
    duration: Infinity,
    closeButton: true,
    onDismiss: markSeen,
    action: {
      label: "변경 내용",
      onClick: () => {
        markSeen();
        if (check.githubReleasesUrl) openExternalLink(check.githubReleasesUrl);
      },
    },
  });
}
