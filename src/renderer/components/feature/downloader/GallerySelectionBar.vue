<script setup lang="ts">
import { Button } from "@/components/ui/button";
import { Icon } from "@iconify/vue";

defineProps<{
  count: number;
  /** Shift 범위의 안 불러온 구간을 받아 오는 중 */
  loading?: boolean;
  /** 큐에 넣는 중 */
  busy?: boolean;
}>();

const emit = defineEmits<{
  clear: [];
  download: [];
}>();
</script>

<template>
  <!--
    스크롤러의 마지막 자식으로 두고 sticky로 바닥에 붙인다. 스크롤러 바깥에
    래퍼를 씌워 absolute로 띄우면 가상 스크롤의 DOM 계층이 한 겹 늘어난다.
    흐름 안에 있어서 마지막 행이 이 바에 가리지 않을 만큼 스크롤 여유도 생긴다.
  -->
  <div
    role="toolbar"
    aria-label="선택한 작품"
    class="bg-popover text-popover-foreground sticky bottom-2 z-50 mx-auto mt-2 flex w-fit max-w-full items-center gap-3 rounded-xl border py-2 pr-2 pl-4 shadow-lg"
  >
    <span
      class="flex items-center gap-2 text-sm font-semibold whitespace-nowrap"
    >
      <Icon
        :icon="
          loading
            ? 'svg-spinners:ring-resize'
            : 'solar:check-square-bold-duotone'
        "
        class="text-primary size-5"
      />
      {{ count }}개 선택됨
    </span>
    <span
      class="text-muted-foreground hidden text-xs whitespace-nowrap md:inline pointer-coarse:hidden"
    >
      Shift+클릭으로 범위 선택
    </span>
    <Button variant="ghost" size="sm" :disabled="busy" @click="emit('clear')">
      선택 해제
    </Button>
    <Button
      size="sm"
      :disabled="count === 0 || loading || busy"
      @click="emit('download')"
    >
      <Icon
        :icon="
          busy ? 'svg-spinners:ring-resize' : 'solar:download-bold-duotone'
        "
        class="size-4"
      />
      {{ count }}개 다운로드
    </Button>
  </div>
</template>
