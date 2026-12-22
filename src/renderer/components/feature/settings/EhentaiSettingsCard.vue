<script setup lang="ts">
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Icon } from "@iconify/vue";
import SettingItem from "@/components/feature/settings/SettingItem.vue";
import {
  checkEhentaiConnection,
  getEhentaiOriginalsPause,
  getEhentaiStatus,
  ipcRenderer,
  resumeEhentaiOriginalsNow,
  setEhentaiCookie,
} from "@/api";
import { EHENTAI_STATUS_KEY } from "@/composables/useUnifiedSearch";
import { ehLimitsText, ehOriginalsPauseText } from "@/lib/unifiedSearch";
import { useDownloadQueueStore } from "@/store/downloadQueueStore";
import { useQueryClient } from "@tanstack/vue-query";
import { storeToRefs } from "pinia";
import type { AcceptableValue } from "reka-ui";
import type {
  EhConnectionStatus,
  EhOriginalsMode,
  EhOriginalsPause,
  IpcListener,
} from "../../../../types/ipc";
import { computed, onMounted, onUnmounted, ref } from "vue";
import { toast } from "vue-sonner";

const COOKIE_SNIPPET =
  "copy(document.cookie.split('; ').filter(c => /^(ipb_member_id|ipb_pass_hash)=/.test(c)).join('; '))";

const STATUS_TEXT: Record<EhConnectionStatus, string> = {
  ok: "정상 연결되었습니다.",
  sadPanda: "로그인은 됐지만 ExHentai 접근 권한이 없습니다(판다 화면).",
  invalidCookie: "쿠키가 틀렸거나 ExHentai 접근 권한이 없습니다.",
  noCookie: "저장된 쿠키가 없습니다.",
  failed: "연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.",
};

type ResultLine =
  | { kind: "status"; status: EhConnectionStatus }
  | { kind: "error"; message: string };

const hasCookie = ref(false);
const cookieInput = ref("");
const saving = ref(false);
const checking = ref(false);
const showHelp = ref(false);
const result = ref<ResultLine | null>(null);

const busy = computed(() => saving.value || checking.value);

const resultText = computed(() => {
  if (!result.value) return "";
  return result.value.kind === "error"
    ? result.value.message
    : STATUS_TEXT[result.value.status];
});

const resultClass = computed(() => {
  if (!result.value) return "";
  if (result.value.kind === "error") return "text-destructive";
  if (result.value.status === "ok") return "text-emerald-600";
  if (result.value.status === "noCookie") return "text-muted-foreground";
  return "text-destructive";
});

const queryClient = useQueryClient();
const downloadQueueStore = useDownloadQueueStore();
const { ehLimits, isEhLimitsLoading } = storeToRefs(downloadQueueStore);

const limitsText = computed(() => {
  if (ehLimits.value) return ehLimitsText(ehLimits.value);
  return isEhLimitsLoading.value ? "확인 중…" : "불러오지 못했습니다.";
});

const loadStatus = async () => {
  try {
    hasCookie.value = (await getEhentaiStatus()).hasCookie;
  } catch (error) {
    toast.error((error as Error).message);
  }
  // 다운로더 통합 모드가 쿠키 여부를 따로 들고 있다
  void queryClient.invalidateQueries({ queryKey: [EHENTAI_STATUS_KEY] });
  if (hasCookie.value) void downloadQueueStore.refreshEhLimits();
};

const ORIGINALS_MODE_TEXT: Record<EhOriginalsMode, string> = {
  off: "리샘플링 이미지로 받습니다.",
  free: "올라온 지 3개월 이내이거나, 1년 이내이면서 혼잡 시간이 아닐 때 원본을 받습니다. 그래도 GP가 빠지면 24시간 동안 리샘플링으로 받습니다.",
  always:
    "GP를 사용해 원본을 받습니다. GP가 모자라면 ExHentai 다운로드를 모두 멈춥니다.",
};

const originalsMode = ref<EhOriginalsMode>("free");
const originalsPause = ref<EhOriginalsPause>({ until: null });

const pauseText = computed(() =>
  originalsMode.value === "free"
    ? ehOriginalsPauseText(originalsPause.value)
    : null,
);

const loadOriginalsSetting = async () => {
  const mode = await ipcRenderer.invoke(
    "get-config-value",
    "ehentaiOriginalsMode",
  );
  if (mode === "off" || mode === "free" || mode === "always") {
    originalsMode.value = mode;
  }
  try {
    originalsPause.value = await getEhentaiOriginalsPause();
  } catch (error) {
    toast.error((error as Error).message);
  }
};

const onOriginalsModeChange = async (value: AcceptableValue) => {
  if (value !== "off" && value !== "free" && value !== "always") return;
  originalsMode.value = value;
  await ipcRenderer.invoke("set-config", {
    key: "ehentaiOriginalsMode",
    value,
  });
};

const onResumeOriginals = async () => {
  try {
    await resumeEhentaiOriginalsNow();
  } catch (error) {
    toast.error((error as Error).message);
  }
};

// 토스트는 Layout이 띄운다. 여기서는 쉬는 중 줄만 맞춘다
const handlePauseChanged: IpcListener<"ehentai-originals-pause-changed"> = (
  _event,
  pause,
) => {
  originalsPause.value = pause;
};

onMounted(() => {
  void loadOriginalsSetting();
  ipcRenderer.on("ehentai-originals-pause-changed", handlePauseChanged);
});

onUnmounted(() => {
  ipcRenderer.off("ehentai-originals-pause-changed", handlePauseChanged);
});

const runCheck = async () => {
  checking.value = true;
  try {
    result.value = { kind: "status", status: await checkEhentaiConnection() };
  } catch (error) {
    result.value = null;
    toast.error((error as Error).message);
  } finally {
    checking.value = false;
  }
};

const applyCookie = async (raw: string) => {
  saving.value = true;
  try {
    await setEhentaiCookie(raw);
  } catch (error) {
    result.value = { kind: "error", message: (error as Error).message };
    return;
  } finally {
    saving.value = false;
  }
  cookieInput.value = "";
  await loadStatus();
  await runCheck();
};

const onSave = () => {
  const raw = cookieInput.value.trim();
  if (!raw) return;
  applyCookie(raw);
};

const onClear = () => applyCookie("");

onMounted(loadStatus);
</script>

<template>
  <Card data-testid="eh-settings-card">
    <CardHeader>
      <CardTitle>ExHentai</CardTitle>
      <CardDescription>
        ExHentai 접근에 쓰는 로그인 쿠키를 저장합니다.
      </CardDescription>
    </CardHeader>
    <CardContent class="space-y-6">
      <div class="space-y-2">
        <SettingItem
          label-for="eh-cookie-input"
          title="로그인 쿠키"
          :subtitle="hasCookie ? '저장됨' : '저장된 쿠키가 없습니다.'"
          class="flex-wrap"
        >
          <div class="flex w-full items-center gap-2 sm:w-auto">
            <Input
              id="eh-cookie-input"
              v-model="cookieInput"
              type="password"
              autocomplete="off"
              placeholder="ipb_member_id=...; ipb_pass_hash=..."
              class="min-w-0 flex-1 sm:w-[260px] sm:flex-none"
              data-testid="eh-cookie-input"
              @keyup.enter="onSave"
            />
            <Button
              variant="secondary"
              :disabled="busy || !cookieInput.trim()"
              data-testid="eh-cookie-save"
              @click="onSave"
            >
              저장
            </Button>
            <Button
              variant="outline"
              :disabled="busy || !hasCookie"
              data-testid="eh-cookie-clear"
              @click="onClear"
            >
              지우기
            </Button>
          </div>
        </SettingItem>

        <Button
          variant="link"
          size="sm"
          class="h-auto px-0"
          :aria-expanded="showHelp"
          @click="showHelp = !showHelp"
        >
          <Icon
            :icon="
              showHelp
                ? 'solar:alt-arrow-up-line-duotone'
                : 'solar:alt-arrow-down-line-duotone'
            "
          />
          쿠키 꺼내는 방법
        </Button>
        <div
          v-if="showHelp"
          class="text-muted-foreground space-y-2 rounded-lg border p-3 text-sm"
        >
          <p>
            e-hentai.org에 로그인한 탭에서 F12 → Console에 아래 줄을 붙여 넣으면
            쿠키가 복사됩니다.
          </p>
          <code
            class="bg-muted text-foreground block rounded px-2 py-1.5 text-xs break-all select-all"
            >{{ COOKIE_SNIPPET }}</code
          >
        </div>
      </div>

      <div class="space-y-2">
        <SettingItem title="연결 확인">
          <Button
            variant="secondary"
            :disabled="busy"
            data-testid="eh-check-connection"
            @click="runCheck"
          >
            <Icon v-if="checking" icon="svg-spinners:ring-resize" />
            연결 확인
          </Button>
        </SettingItem>
        <p
          v-if="resultText"
          class="text-sm"
          :class="resultClass"
          data-testid="eh-connection-result"
        >
          {{ resultText }}
        </p>
      </div>

      <SettingItem v-if="hasCookie" title="한도와 GP" :subtitle="limitsText">
        <Button
          variant="outline"
          size="icon"
          title="다시 읽기"
          :disabled="isEhLimitsLoading"
          data-testid="eh-limits-refresh"
          @click="downloadQueueStore.refreshEhLimits()"
        >
          <Icon
            :icon="
              isEhLimitsLoading
                ? 'svg-spinners:ring-resize'
                : 'solar:refresh-bold-duotone'
            "
            class="h-4 w-4"
          />
        </Button>
      </SettingItem>

      <div class="space-y-2">
        <SettingItem
          label-for="eh-originals-mode"
          title="원본 이미지"
          :subtitle="ORIGINALS_MODE_TEXT[originalsMode]"
        >
          <Select
            :model-value="originalsMode"
            @update:model-value="onOriginalsModeChange"
          >
            <SelectTrigger
              id="eh-originals-mode"
              class="w-[140px] shrink-0"
              data-testid="eh-originals-mode"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">받지 않음</SelectItem>
              <SelectItem value="free">무료일 때만</SelectItem>
              <SelectItem value="always">항상</SelectItem>
            </SelectContent>
          </Select>
        </SettingItem>
        <div
          v-if="pauseText"
          class="flex items-center justify-between gap-2 rounded-lg border p-3"
          data-testid="eh-originals-pause"
        >
          <p class="text-muted-foreground text-sm">{{ pauseText }}</p>
          <Button
            variant="outline"
            size="sm"
            class="shrink-0"
            @click="onResumeOriginals"
          >
            지금 해제
          </Button>
        </div>
      </div>
    </CardContent>
  </Card>
</template>
