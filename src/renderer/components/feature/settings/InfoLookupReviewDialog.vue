<script setup lang="ts">
import { ipcRenderer } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { buildCoverUrl } from "@/lib/bookCard";
import { Icon } from "@iconify/vue";
import { useQuery, useQueryClient } from "@tanstack/vue-query";
import { computed, ref, watch } from "vue";
import { toast } from "vue-sonner";
import CoverCardShell from "../parts/CoverCardShell.vue";
import InfoLookupCandidateCard from "./InfoLookupCandidateCard.vue";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();

const queryClient = useQueryClient();
const { data: pending } = useQuery({
  queryKey: ["info-lookup-pending"],
  queryFn: () => ipcRenderer.invoke("get-info-lookup-pending"),
});

const index = ref(0);
const selectedId = ref<number | null>(null);
const isSaving = ref(false);

const total = computed(() => pending.value?.length ?? 0);
const current = computed(() => pending.value?.[index.value] ?? null);

// 저장하면 목록이 줄어 같은 자리에 다음 책이 온다. 마지막 책이었을 때만 당긴다
watch(total, (count) => {
  index.value = Math.min(index.value, Math.max(count - 1, 0));
});
watch(
  () => current.value?.path,
  () => {
    selectedId.value = null;
  },
);

const move = (step: number) => {
  index.value = Math.min(Math.max(index.value + step, 0), total.value - 1);
};

const resolve = async (galleryId: number | null) => {
  if (!current.value || isSaving.value) return;
  isSaving.value = true;
  try {
    const result = await ipcRenderer.invoke("resolve-info-lookup", {
      path: current.value.path,
      galleryId,
    });
    if (!result.success) {
      toast.error("저장하지 못했습니다.", { description: result.error });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["info-lookup-pending"] });
  } finally {
    isSaving.value = false;
  }
};
</script>

<template>
  <Dialog :open="props.open" @update:open="emit('update:open', $event)">
    <DialogContent class="flex max-h-[90vh] flex-col sm:max-w-[860px]">
      <DialogHeader>
        <DialogTitle>확인이 필요한 책</DialogTitle>
        <DialogDescription>
          책과 같은 작품을 고르면 그 정보로 info.txt를 만듭니다.
        </DialogDescription>
      </DialogHeader>

      <p
        v-if="!current"
        class="text-muted-foreground py-10 text-center text-sm"
      >
        확인할 책이 없습니다.
      </p>

      <template v-else>
        <div class="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label="이전 책"
            :disabled="index === 0"
            @click="move(-1)"
          >
            <Icon icon="solar:alt-arrow-left-linear" class="h-4 w-4" />
          </Button>
          <span class="text-muted-foreground text-sm tabular-nums">
            {{ index + 1 }} / {{ total }}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label="다음 책"
            :disabled="index >= total - 1"
            @click="move(1)"
          >
            <Icon icon="solar:alt-arrow-right-linear" class="h-4 w-4" />
          </Button>
        </div>

        <!-- 스크롤 영역과 격자를 한 요소에 두면 넘칠 때 행 높이가 줄어 표지가 눌린다 -->
        <div class="min-h-0 flex-1 overflow-y-auto pr-1">
          <div
            class="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3"
          >
            <CoverCardShell
              class="cursor-default"
              :cover-url="buildCoverUrl(current.coverPath, 0)"
              :alt="current.title"
            >
              <template #badges>
                <Badge class="absolute top-2 right-2 z-40">내 책</Badge>
              </template>
              <template #overlay>
                <p
                  class="line-clamp-2 text-[13px] leading-snug font-bold break-all [text-shadow:0_1px_3px_rgb(0_0_0/0.9)]"
                  :title="current.title"
                >
                  {{ current.title }}
                </p>
                <p class="mt-0.5 text-xs text-white/80 tabular-nums">
                  {{ current.pageCount }}쪽
                </p>
              </template>
            </CoverCardShell>

            <InfoLookupCandidateCard
              v-for="candidate in current.candidates"
              :key="candidate.id"
              :candidate="candidate"
              :selected="selectedId === candidate.id"
              @select="selectedId = candidate.id"
            />
          </div>
        </div>

        <DialogFooter class="gap-2">
          <Button variant="ghost" :disabled="isSaving" @click="resolve(null)">
            해당 없음
          </Button>
          <Button
            :disabled="selectedId === null || isSaving"
            @click="resolve(selectedId)"
          >
            <Icon
              v-if="isSaving"
              icon="svg-spinners:ring-resize"
              class="h-4 w-4"
            />
            고른 작품으로 저장
          </Button>
        </DialogFooter>
      </template>
    </DialogContent>
  </Dialog>
</template>
