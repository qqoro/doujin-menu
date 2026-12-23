<script setup lang="ts">
import { Progress } from "@/components/ui/progress";
import { AUTO_DISMISS_DELAY, useJobStore } from "@/store/jobStore";
import { Icon } from "@iconify/vue";
import { storeToRefs } from "pinia";
import { computed } from "vue";

const jobStore = useJobStore();
const { status, scanSummary, completionId } = storeToRefs(jobStore);

const scan = computed(() => status.value.scan);

const PHASE_MESSAGES = {
  counting: "파일 수 확인 중...",
  scanning: "스캔 중...",
  thumbnails: "썸네일 생성 중...",
  series: "시리즈 감지 중...",
} as const;

const phaseMessage = computed(() =>
  scan.value ? PHASE_MESSAGES[scan.value.phase] : "",
);

// 폴더가 하나뿐이면 순번을 붙이지 않는다
const folderText = computed(() =>
  scan.value && scan.value.folderCount > 1
    ? `${scan.value.folderIndex}/${scan.value.folderCount} 폴더`
    : "",
);

const statsSummary = computed(() => {
  const counts = scan.value
    ? {
        added: scan.value.addedCount,
        updated: scan.value.updatedCount,
        deleted: scan.value.deletedCount,
      }
    : scanSummary.value;
  if (!counts) return null;

  const parts: string[] = [];
  if (counts.added > 0) parts.push(`추가: ${counts.added}`);
  if (counts.updated > 0) parts.push(`업데이트: ${counts.updated}`);
  if (counts.deleted > 0) parts.push(`삭제: ${counts.deleted}`);
  return parts.length > 0 ? parts.join(" | ") : null;
});

// 현재 처리 중인 파일명 (말줄임표 처리)
const displayFileName = computed(() => {
  const fileName = scan.value?.currentFile;
  if (!fileName) return null;
  return fileName.length > 50 ? fileName.substring(0, 47) + "..." : fileName;
});

// 진행률 텍스트 (예: "50/100")
const progressText = computed(() => {
  if (!scan.value || scan.value.totalCount === 0) return "";
  return `${scan.value.processedCount}/${scan.value.totalCount}`;
});
</script>

<template>
  <div
    v-if="scan || scanSummary"
    class="bg-primary/5 border-primary/20 mb-4 rounded-lg border p-4"
  >
    <!-- 완료 상태 -->
    <div v-if="!scan && scanSummary">
      <div class="flex items-center gap-3">
        <div
          class="bg-primary/10 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full"
        >
          <Icon
            icon="solar:check-circle-bold-duotone"
            class="text-primary h-6 w-6"
          />
        </div>
        <div class="flex-grow">
          <div class="flex items-center gap-2">
            <span class="font-medium">스캔 완료</span>
            <span v-if="statsSummary" class="text-muted-foreground text-sm">
              ({{ statsSummary }})
            </span>
          </div>
          <div class="text-muted-foreground text-xs">
            총 {{ scanSummary.processed }}개 항목 처리됨
          </div>
        </div>
        <button
          class="text-muted-foreground hover:text-foreground text-sm underline"
          @click="jobStore.dismissScanSummary()"
        >
          닫기
        </button>
      </div>

      <!-- 자동으로 닫히기까지 남은 시간 -->
      <div class="bg-primary/10 mt-3 h-1 overflow-hidden rounded-full">
        <div
          :key="completionId"
          class="dismiss-bar bg-primary/50 h-full"
          :style="{ animationDuration: `${AUTO_DISMISS_DELAY}ms` }"
        />
      </div>
    </div>

    <!-- 스캔 중 상태 -->
    <div v-else-if="scan" class="flex items-center gap-3">
      <div
        class="bg-primary/10 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full"
      >
        <Icon icon="svg-spinners:ring-resize" class="text-primary h-6 w-6" />
      </div>
      <div class="min-w-0 flex-grow">
        <div class="mb-1 flex items-center justify-between gap-2">
          <span class="font-medium">
            {{ phaseMessage }}
            <span
              v-if="folderText"
              class="text-muted-foreground ml-1 text-sm font-normal"
            >
              {{ folderText }}
            </span>
          </span>
          <span class="text-muted-foreground text-sm">{{ progressText }}</span>
        </div>
        <Progress :value="scan.progress" class="mb-2 h-2" />
        <div class="flex items-center justify-between gap-4">
          <div
            v-if="displayFileName"
            class="text-muted-foreground truncate text-xs"
          >
            {{ displayFileName }}
          </div>
          <div
            v-if="statsSummary"
            class="text-muted-foreground flex-shrink-0 text-xs"
          >
            {{ statsSummary }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
@keyframes dismiss-countdown {
  from {
    transform: scaleX(1);
  }
  to {
    transform: scaleX(0);
  }
}

.dismiss-bar {
  transform-origin: left;
  animation: dismiss-countdown linear forwards;
}
</style>
