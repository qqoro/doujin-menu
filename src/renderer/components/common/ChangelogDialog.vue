<script setup lang="ts">
import { getAppVersion, ipcRenderer } from "@/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { changelogData } from "@/lib/changelog";
import { useQuery } from "@tanstack/vue-query";

defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [boolean] }>();

const { data: version } = useQuery({
  queryKey: ["version"],
  queryFn: async () => {
    return getAppVersion();
  },
});

// 브라우저에서는 새로고침·탭 닫기에 언마운트가 오지 않으므로 닫는 시점에 저장한다
const setOpen = (value: boolean) => {
  emit("update:open", value);
  if (value || !version.value) {
    return;
  }

  ipcRenderer.invoke("set-config", {
    key: "lastSeenChangelog",
    value: version.value,
  });
};
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogContent class="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>새로운 변경 사항</DialogTitle>
        <DialogDescription>
          동인메뉴판이 업데이트되었습니다. 다음은 새로운 기능 및 변경
          사항입니다.
        </DialogDescription>
      </DialogHeader>
      <div
        class="flex h-96 w-full flex-col gap-6 overflow-y-auto rounded-md border p-4"
      >
        <div
          v-for="changelog in changelogData"
          :key="changelog.version"
          class="flex flex-col gap-2"
        >
          <h1 class="mb-2 border-b pb-1 text-xl">v{{ changelog.version }}</h1>
          <div v-for="(change, index) in changelog.changes" :key="index">
            <h3 class="font-semibold">{{ change.title }}</h3>
            <ul
              class="text-muted-foreground mt-2 list-disc space-y-1 pl-6 text-sm"
            >
              <li v-for="(item, itemIndex) in change.items" :key="itemIndex">
                {{ item }}
              </li>
            </ul>
          </div>
        </div>
      </div>
      <DialogFooter>
        <Button @click="setOpen(false)">확인</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
