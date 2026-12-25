<script setup lang="ts">
import { closeCurrentWindow, ipcRenderer } from "@/api";
import ViewerGalleryDownload from "@/components/feature/viewer/ViewerGalleryDownload.vue";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { IS_REMOTE, IS_TOUCH_BROWSER } from "@/lib/runtime";
import { useViewerStore } from "@/store/viewerStore";
import { Icon } from "@iconify/vue";
import { storeToRefs } from "pinia";
import { computed } from "vue";
import { useRouter } from "vue-router";

defineProps<{
  /** 뷰어가 별도 창으로 열렸는지. 창 제어 버튼을 보이고 뒤로 가기가 창 닫기가 된다 */
  isNewWindow: boolean;
  isMaximized: boolean;
  inSeries: boolean;
}>();

const router = useRouter();
const store = useViewerStore();
const { bookTitle, gallery, galleryId, isAutoPlay, is_favorite } =
  storeToRefs(store);

const isGallery = computed(() => galleryId.value !== null);

const ICON_BUTTON =
  "text-background hover:bg-background/15 hover:text-background size-8";

const minimizeWindow = () => ipcRenderer.send("minimize-window");
const maximizeToggleWindow = () => ipcRenderer.send("maximize-toggle-window");
</script>

<template>
  <div
    data-viewer-controls
    class="bg-muted-foreground/65 supports-[backdrop-filter]:bg-muted-foreground/55 fixed top-0 right-0 left-0 z-50 box-content flex h-12 items-center justify-between gap-2 pt-[env(safe-area-inset-top)] pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] backdrop-blur-sm transition-opacity duration-300 supports-[backdrop-filter]:backdrop-blur-sm"
    style="-webkit-app-region: drag"
  >
    <TooltipProvider>
      <div class="flex min-w-0 flex-1 items-center gap-1">
        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon"
              :class="ICON_BUTTON"
              style="-webkit-app-region: no-drag"
              @click="isNewWindow ? closeCurrentWindow() : router.back()"
            >
              <Icon icon="solar:alt-arrow-left-line-duotone" class="size-5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p v-if="isNewWindow" class="flex items-center gap-1">
              {{ IS_REMOTE ? "탭 닫기" : "창 닫기" }} <kbd>Esc</kbd>
            </p>
            <p v-else class="flex items-center gap-1">
              {{ isGallery ? "돌아가기" : "라이브러리로 돌아가기" }}
              <kbd>Esc</kbd>
            </p>
          </TooltipContent>
        </Tooltip>
        <h1 class="text-background truncate px-2 text-xl font-bold">
          {{ bookTitle || "만화책 뷰어" }}
        </h1>
      </div>
      <div class="flex items-center gap-1">
        <!-- 시리즈 네비게이션 버튼 -->
        <div
          v-if="inSeries"
          class="border-background/25 mr-1 flex items-center gap-1 border-r pr-1"
        >
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="ghost"
                size="icon"
                :class="ICON_BUTTON"
                style="-webkit-app-region: no-drag"
                @click="store.loadPrevBookInSeries()"
              >
                <Icon icon="solar:skip-previous-bold-duotone" class="size-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <p class="flex items-center gap-1">
                시리즈 이전 권 <kbd>Shift</kbd>+<kbd>[</kbd>
              </p>
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="ghost"
                size="icon"
                :class="ICON_BUTTON"
                style="-webkit-app-region: no-drag"
                @click="store.loadNextBookInSeries()"
              >
                <Icon icon="solar:skip-next-bold-duotone" class="size-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <p class="flex items-center gap-1">
                시리즈 다음 권 <kbd>Shift</kbd>+<kbd>]</kbd>
              </p>
            </TooltipContent>
          </Tooltip>
        </div>
        <Tooltip v-if="!isGallery">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon"
              :class="ICON_BUTTON"
              style="-webkit-app-region: no-drag"
              @click="store.loadPrevBook()"
            >
              <Icon icon="solar:rewind-back-bold-duotone" class="size-5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p class="flex items-center gap-1">이전 책 <kbd>[</kbd></p>
          </TooltipContent>
        </Tooltip>
        <!-- 터치 기기는 하단 칩 바의 ▶를 쓴다 -->
        <Tooltip v-if="!IS_TOUCH_BROWSER">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon"
              :class="ICON_BUTTON"
              style="-webkit-app-region: no-drag"
              @click="store.toggleAutoPlay"
            >
              <Icon
                :icon="
                  isAutoPlay
                    ? 'solar:pause-bold-duotone'
                    : 'solar:play-bold-duotone'
                "
                class="size-5"
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <div class="grid grid-cols-2 gap-x-2 gap-y-1">
              <span>자동 재생</span>
              <div class="flex items-center gap-1">
                <kbd>Ctrl</kbd>+<kbd>1-9</kbd>
              </div>
              <span>정지</span>
              <div class="flex items-center gap-1">
                <kbd>Ctrl</kbd>+<kbd>0</kbd>
              </div>
            </div>
          </TooltipContent>
        </Tooltip>
        <Tooltip v-if="!isGallery">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon"
              :class="ICON_BUTTON"
              style="-webkit-app-region: no-drag"
              @click="store.loadNextBook()"
            >
              <Icon icon="solar:rewind-forward-bold-duotone" class="size-5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p class="flex items-center gap-1">다음 책 <kbd>]</kbd></p>
          </TooltipContent>
        </Tooltip>
        <!-- 랜덤 책 버튼 -->
        <Tooltip v-if="!isGallery">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon"
              :class="ICON_BUTTON"
              style="-webkit-app-region: no-drag"
              @click="store.loadNextBook('random')"
            >
              <Icon icon="solar:shuffle-bold-duotone" class="size-5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p class="flex items-center gap-1">랜덤 책 <kbd>\</kbd></p>
          </TooltipContent>
        </Tooltip>
        <ViewerGalleryDownload v-if="gallery" :gallery="gallery" />
        <Tooltip v-if="!isGallery">
          <TooltipTrigger as-child>
            <Button
              variant="ghost"
              size="icon"
              :class="ICON_BUTTON"
              style="-webkit-app-region: no-drag"
              @click="store.toggleFavorite()"
            >
              <Icon
                :icon="
                  is_favorite ? 'solar:star-bold-duotone' : 'solar:star-outline'
                "
                class="size-5"
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>즐겨찾기</p>
          </TooltipContent>
        </Tooltip>
        <!-- 새 창 모드일 때 윈도우 타이틀바 스타일 창 제어 버튼 -->
        <div
          v-if="isNewWindow && !IS_REMOTE"
          class="border-background/25 ml-1 flex items-stretch border-l"
          style="-webkit-app-region: no-drag"
        >
          <button
            type="button"
            class="text-background hover:bg-background/15 flex w-9 items-center justify-center transition-colors"
            title="최소화"
            @click="minimizeWindow"
          >
            <Icon icon="lucide:minus" class="size-4" />
          </button>
          <button
            type="button"
            class="text-background hover:bg-background/15 flex w-9 items-center justify-center transition-colors"
            :title="isMaximized ? '최대화 복원' : '최대화'"
            @click="maximizeToggleWindow"
          >
            <Icon
              :icon="isMaximized ? 'lucide:copy' : 'lucide:square'"
              class="size-3.5"
            />
          </button>
          <button
            type="button"
            class="text-background hover:bg-destructive hover:text-destructive-foreground flex w-9 items-center justify-center transition-colors"
            title="닫기"
            @click="closeCurrentWindow"
          >
            <Icon icon="lucide:x" class="size-4" />
          </button>
        </div>
      </div>
    </TooltipProvider>
  </div>
</template>

<style scoped>
* {
  user-select: none;
}
</style>
