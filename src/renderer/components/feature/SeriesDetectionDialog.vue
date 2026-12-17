<script setup lang="ts">
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Icon } from "@iconify/vue";
import { computed, onMounted, ref, watch } from "vue";
import { ipcRenderer } from "@/api";
import type { SeriesRange } from "../../../types/ipc";

interface Props {
  open: boolean;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  "update:open": [value: boolean];
  confirm: [options: { range: SeriesRange; minBooks: number }];
}>();

// 설정값 저장
const saveSettings = async () => {
  const settings = {
    range: range.value,
    minBooks: minBooks.value,
  };
  await ipcRenderer.invoke("set-config", {
    key: "seriesDetectionSettings",
    value: settings,
  });
};

// 감지 옵션
const RANGE_OPTIONS: {
  value: SeriesRange;
  label: string;
  description: string;
}[] = [
  {
    value: "strict",
    label: "엄격",
    description: "작가와 작품명이 같고 권만 다른 책을 묶습니다.",
  },
  {
    value: "normal",
    label: "보통",
    description:
      "작가 정보가 없는 책도 작품명이 같고 권만 다르면 함께 묶습니다.",
  },
  {
    value: "wide",
    label: "넓게",
    description: "같은 작가의 책 중 부제만 다른 연작까지 묶습니다.",
  },
];
const range = ref<SeriesRange>("wide");
const rangeDescription = computed(
  () => RANGE_OPTIONS.find(({ value }) => value === range.value)?.description,
);
// 고른 항목을 다시 누르면 빈 값이 온다
const setRange = (value: unknown) => {
  const option = RANGE_OPTIONS.find((item) => item.value === value);
  if (option) range.value = option.value;
};
const minBooks = ref(2);

// config에서 설정값 불러오기
onMounted(async () => {
  const config = (await ipcRenderer.invoke("get-config")) as {
    seriesDetectionSettings?: {
      range?: SeriesRange;
      minBooks?: number;
    };
  };
  if (config.seriesDetectionSettings) {
    range.value = config.seriesDetectionSettings.range ?? "wide";
    minBooks.value = config.seriesDetectionSettings.minBooks ?? 2;
  }
});

// 설정값 변경 시 자동 저장
watch([range, minBooks], () => {
  saveSettings();
});

// 다이얼로그 닫기
const closeDialog = () => {
  emit("update:open", false);
};

// 확정 실행
const handleConfirm = () => {
  emit("confirm", {
    range: range.value,
    minBooks: minBooks.value,
  });
};
</script>

<template>
  <Dialog :open="props.open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-[500px]">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <Icon
            icon="solar:magic-stick-3-bold-duotone"
            class="text-primary h-5 w-5"
          />
          자동 시리즈 감지 설정
        </DialogTitle>
        <DialogDescription>
          책 제목 패턴을 분석하여 자동으로 시리즈를 감지하고 그룹화합니다.
          <br />
          <span class="text-xs opacity-80">
            • 새 책 추가 시 자동으로 시리즈 감지가 실행됩니다
            <br />
            • 수동으로 편집한 시리즈에는 새로 추가한 책만 들어갑니다
            <br />
            • 자동으로 만든 시리즈는 모두 다시 묶습니다
          </span>
        </DialogDescription>
      </DialogHeader>

      <div class="space-y-6 py-4">
        <!-- 묶는 범위 -->
        <div class="space-y-2">
          <Label>묶는 범위</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            class="w-full"
            :model-value="range"
            @update:model-value="setRange"
          >
            <ToggleGroupItem
              v-for="option in RANGE_OPTIONS"
              :key="option.value"
              :value="option.value"
              class="flex-1"
            >
              {{ option.label }}
            </ToggleGroupItem>
          </ToggleGroup>
          <p class="text-muted-foreground text-xs">
            {{ rangeDescription }}
          </p>
        </div>

        <!-- 최소 책 수 -->
        <div class="space-y-2">
          <Label for="minBooks">최소 책 수</Label>
          <Input
            id="minBooks"
            v-model.number="minBooks"
            type="number"
            min="2"
            max="10"
          />
          <p class="text-muted-foreground text-xs">
            시리즈로 인정하기 위한 최소 책 수입니다. 같은 권의 중복본은 한
            권으로 셉니다.
          </p>
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" @click="closeDialog">취소</Button>
        <Button @click="handleConfirm">
          <Icon icon="solar:play-bold-duotone" class="h-4 w-4" />
          실행
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
