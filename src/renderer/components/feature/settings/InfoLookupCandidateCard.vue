<script setup lang="ts">
import { Badge } from "@/components/ui/badge";
import { remotePageUrl } from "@/lib/remotePage";
import { loadTempThumbnail, peekTempThumbnail } from "@/lib/tempThumbnailCache";
import { Icon } from "@iconify/vue";
import type { InfoLookupCandidate } from "@/../types/ipc";
import { computed, ref, watch } from "vue";
import CoverCardShell from "../parts/CoverCardShell.vue";

const props = defineProps<{
  candidate: InfoLookupCandidate;
  selected: boolean;
  /** 보여 줄 쪽(0부터). 0은 표지 썸네일이다 */
  pageIndex: number;
}>();

const emit = defineEmits<{ select: []; confirm: [] }>();

// 히토미 썸네일은 레퍼러가 필요해 메인이 받아 둔 파일 주소로 바꿔 쓴다
const coverUrl = ref("");
watch(
  () => props.candidate,
  async ({ id, thumbnailUrl }) => {
    coverUrl.value = peekTempThumbnail(id, thumbnailUrl) ?? "";
    if (coverUrl.value) return;
    const loaded = await loadTempThumbnail(
      id,
      thumbnailUrl,
      `https://hitomi.la/reader/${id}.html`,
    );
    if (props.candidate.id === id) coverUrl.value = loaded ?? "";
  },
  { immediate: true },
);

const imageUrl = computed(() => {
  if (props.pageIndex === 0) return coverUrl.value;
  return props.pageIndex < props.candidate.pageCount
    ? remotePageUrl(props.candidate.id, props.pageIndex)
    : "";
});

const meta = computed(() =>
  [`${props.candidate.pageCount}쪽`, props.candidate.language]
    .filter(Boolean)
    .join(" · "),
);
</script>

<template>
  <CoverCardShell
    :cover-url="imageUrl"
    :alt="candidate.title"
    :is-focused="selected"
    @click="emit('select')"
    @dblclick="emit('confirm')"
  >
    <template #badges>
      <Badge
        v-if="candidate.sameCover"
        variant="secondary"
        class="absolute top-2 right-2 z-40 gap-1"
      >
        <Icon icon="solar:gallery-check-bold-duotone" class="h-3 w-3" />
        표지 일치
      </Badge>
    </template>

    <template #overlay>
      <p
        class="line-clamp-2 text-[13px] leading-snug font-bold break-all [text-shadow:0_1px_3px_rgb(0_0_0/0.9)]"
        :title="candidate.title"
      >
        {{ candidate.title }}
      </p>
      <p class="mt-0.5 text-xs text-white/80 tabular-nums">{{ meta }}</p>
    </template>
  </CoverCardShell>
</template>
