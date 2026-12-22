<script setup lang="ts">
import { ipcRenderer } from "@/api";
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
import { Icon } from "@iconify/vue";
import { computed, ref, watch } from "vue";
import type { ServerFolderListing } from "../../../types/ipc";

// 서버에는 폴더 선택 창을 띄울 PC가 없어서 서버 안의 폴더를 브라우저에서 고른다
const props = defineProps<{
  title: string;
  description?: string;
  initial?: string;
  /** 파일을 받을 폴더를 고를 때 켠다. 쓸 수 없는 폴더는 막고, 없는 폴더는 만들 수 있게 한다 */
  requireWritable?: boolean;
}>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ submit: [path: string] }>();

type Listing = Extract<ServerFolderListing, { success: true }>;

const typedPath = ref("");
const listing = ref<Listing | null>(null);
const errorMessage = ref("");
const missingPath = ref("");
const loading = ref(false);
let latestRequest = 0;

const unwritable = computed(
  () => props.requireWritable && listing.value?.writable === false,
);
// 드라이브나 루트 전체는 고르지 못한다
const selectable = computed(
  () => !!listing.value && listing.value.parent !== null && !unwritable.value,
);
const canSubmit = computed(() => {
  const typed = typedPath.value.trim();
  if (loading.value || !typed) return false;
  return typed !== listing.value?.path || selectable.value;
});

/** 폴더를 연다. 그 사이 다른 폴더를 열었거나 실패하면 false */
const browse = async (target: string): Promise<boolean> => {
  const request = ++latestRequest;
  loading.value = true;
  errorMessage.value = "";
  missingPath.value = "";
  try {
    const result = await ipcRenderer.invoke("list-server-folders", target);
    if (request !== latestRequest) return false;
    if (!result.success) {
      errorMessage.value = result.error;
      if (result.missing) missingPath.value = target.trim();
      return false;
    }
    listing.value = result;
    typedPath.value = result.path;
    return true;
  } catch (error) {
    if (request === latestRequest) {
      errorMessage.value = (error as Error).message;
    }
    return false;
  } finally {
    if (request === latestRequest) loading.value = false;
  }
};

watch(
  open,
  async (value) => {
    if (!value) {
      latestRequest++;
      return;
    }
    listing.value = null;
    typedPath.value = "";
    const opened = await browse(props.initial ?? "");
    // 전에 고른 폴더가 사라졌으면 시작 폴더부터 보여 준다
    if (!opened && open.value && props.initial && !listing.value) {
      await browse("");
    }
  },
  { immediate: true },
);

const canCreate = computed(
  () =>
    props.requireWritable &&
    !!missingPath.value &&
    typedPath.value.trim() === missingPath.value,
);

const createFolder = async () => {
  const target = missingPath.value;
  loading.value = true;
  try {
    const result = await ipcRenderer.invoke("create-server-folder", target);
    if (result.success) await browse(target);
    else errorMessage.value = result.error ?? "폴더를 만들지 못했습니다.";
  } catch (error) {
    errorMessage.value = (error as Error).message;
  } finally {
    loading.value = false;
  }
};

const select = async () => {
  // 입력칸을 고치고 바로 누르면 그 경로를 먼저 확인한다
  const typed = typedPath.value.trim();
  if (typed !== listing.value?.path && !(await browse(typed))) return;
  if (!listing.value || !selectable.value) return;
  emit("submit", listing.value.path);
  open.value = false;
};
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-lg" @open-auto-focus.prevent>
      <DialogHeader>
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription v-if="description">
          {{ description }}
        </DialogDescription>
      </DialogHeader>
      <div class="flex min-w-0 flex-col gap-3">
        <form class="flex gap-2" @submit.prevent="browse(typedPath)">
          <Input
            v-model="typedPath"
            class="font-mono text-sm"
            aria-label="서버 안의 폴더 경로"
            autocomplete="off"
            spellcheck="false"
          />
          <Button type="submit" variant="outline" class="shrink-0">이동</Button>
        </form>

        <div
          class="h-64 overflow-y-auto rounded-md border p-1"
          :aria-busy="loading"
        >
          <template v-if="listing">
            <Button
              v-if="listing.parent !== null"
              variant="ghost"
              class="w-full justify-start"
              @click="browse(listing.parent)"
            >
              <Icon icon="solar:arrow-up-linear" class="h-4 w-4 shrink-0" />
              상위 폴더
            </Button>
            <Button
              v-for="folder in listing.folders"
              :key="folder.path"
              variant="ghost"
              class="w-full justify-start"
              @click="browse(folder.path)"
            >
              <Icon icon="solar:folder-bold-duotone" class="h-4 w-4 shrink-0" />
              <span class="truncate">{{ folder.name }}</span>
            </Button>
            <p
              v-if="listing.folders.length === 0"
              class="text-muted-foreground p-3 text-center text-sm"
            >
              하위 폴더가 없습니다.
            </p>
          </template>
        </div>

        <div
          v-if="errorMessage"
          class="flex min-h-8 items-center justify-between gap-2"
        >
          <p class="text-destructive text-sm" role="alert">
            {{ errorMessage }}
          </p>
          <Button
            v-if="canCreate"
            type="button"
            variant="outline"
            size="sm"
            :disabled="loading"
            @click="createFolder"
          >
            <Icon icon="solar:add-folder-bold-duotone" class="h-4 w-4" />
            폴더 만들기
          </Button>
        </div>
        <p v-else-if="unwritable" class="text-destructive text-sm" role="alert">
          서버가 이 폴더에 쓸 권한이 없습니다.
        </p>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" @click="open = false">
          취소
        </Button>
        <Button type="button" :disabled="!canSubmit" @click="select">
          이 폴더 선택
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
