<script setup lang="ts">
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useViewerStore } from "@/store/viewerStore";
import { Icon } from "@iconify/vue";
import { storeToRefs } from "pinia";

const open = defineModel<boolean>("open", { required: true });

const store = useViewerStore();
const {
  readingMode,
  viewerDoublePageView,
  viewerShowCoverAlone,
  autoPlayInterval,
  isAutoPlay,
  isAutoNextBook,
  autoNextBookMode,
  autoPlayStopPage,
} = storeToRefs(store);
</script>

<template>
  <TooltipProvider>
    <Tooltip>
      <Popover v-model:open="open">
        <TooltipTrigger as-child>
          <PopoverTrigger as-child>
            <Button
              variant="ghost"
              size="icon"
              class="text-background hover:bg-background/15 hover:text-background size-8"
            >
              <Icon icon="solar:settings-bold-duotone" class="size-5" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>
          <p>뷰어 설정</p>
        </TooltipContent>
        <PopoverContent class="w-80">
          <div class="grid gap-4">
            <div class="space-y-2">
              <h4 class="leading-none font-medium">보기 설정</h4>
              <p class="text-muted-foreground text-sm">
                페이지를 보는 방식을 설정합니다.
              </p>
            </div>
            <div class="grid gap-2">
              <div class="grid grid-cols-3 items-center gap-4">
                <Label>읽기 방향</Label>
                <div class="col-span-2">
                  <ToggleGroup
                    type="single"
                    :model-value="readingMode"
                    variant="outline"
                    @update:model-value="
                      (mode) => {
                        if (mode)
                          store.setReadingMode(
                            mode as 'ltr' | 'rtl' | 'webtoon',
                          );
                      }
                    "
                  >
                    <ToggleGroupItem
                      value="ltr"
                      aria-label="Left-to-right"
                      class="flex-1"
                    >
                      <Icon
                        icon="solar:arrow-right-bold-duotone"
                        class="h-5 w-5"
                      />
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="rtl"
                      aria-label="Right-to-left"
                      class="flex-1"
                    >
                      <Icon
                        icon="solar:arrow-left-bold-duotone"
                        class="h-5 w-5"
                      />
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="webtoon"
                      aria-label="Webtoon mode"
                      class="flex-1"
                    >
                      <Icon
                        icon="solar:arrow-down-bold-duotone"
                        class="h-5 w-5"
                      />
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>
              </div>
              <div class="grid grid-cols-3 items-center gap-4">
                <Label>더블 페이지</Label>
                <Switch
                  :model-value="viewerDoublePageView"
                  class="col-span-2"
                  :disabled="readingMode === 'webtoon'"
                  @update:model-value="store.setDoublePage"
                />
              </div>
              <div class="grid grid-cols-3 items-center gap-4">
                <Label>표지 따로 보기</Label>
                <Switch
                  :model-value="viewerShowCoverAlone"
                  class="col-span-2"
                  :disabled="!viewerDoublePageView || readingMode === 'webtoon'"
                  @update:model-value="store.setShowCoverAlone"
                />
              </div>
            </div>
          </div>
          <div class="mt-4 grid gap-4 border-t pt-4">
            <div class="space-y-2">
              <h4 class="leading-none font-medium">자동 넘김 설정</h4>
              <p class="text-muted-foreground text-sm">
                자동으로 페이지를 넘기는 기능에 대한 설정입니다.
              </p>
            </div>
            <div class="grid gap-2">
              <div class="grid grid-cols-3 items-center gap-4">
                <Label>넘김 간격</Label>
                <div class="col-span-2 flex items-center gap-2">
                  <Slider
                    :model-value="[autoPlayInterval]"
                    :min="1"
                    :max="30"
                    :step="1"
                    :disabled="isAutoPlay"
                    @update:model-value="
                      (v) => store.setAutoPlayInterval(v![0])
                    "
                  />
                  <span class="font-mono text-sm">{{ autoPlayInterval }}s</span>
                </div>
              </div>
              <div class="grid grid-cols-3 items-center gap-4">
                <Label>다음 책 자동 재생</Label>
                <Switch
                  :model-value="isAutoNextBook"
                  class="col-span-2"
                  @update:model-value="store.toggleAutoNextBook"
                />
              </div>
              <div class="grid grid-cols-3 items-center gap-4">
                <Label>재생 순서</Label>
                <ToggleGroup
                  type="single"
                  :model-value="autoNextBookMode"
                  variant="outline"
                  class="col-span-2"
                  @update:model-value="
                    (mode) => {
                      if (mode)
                        store.setNextBookMode(mode as 'next' | 'random');
                    }
                  "
                >
                  <ToggleGroupItem value="next" class="text-xs"
                    >순차</ToggleGroupItem
                  >
                  <ToggleGroupItem value="random" class="text-xs"
                    >랜덤</ToggleGroupItem
                  >
                </ToggleGroup>
              </div>
              <!-- 자동 넘김 종료 설정 -->
              <div class="grid grid-cols-3 items-center gap-4">
                <Label>자동 넘김 종료</Label>
                <Switch
                  :model-value="autoPlayStopPage !== null"
                  class="col-span-2"
                  @update:model-value="store.toggleAutoPlayStopPage()"
                />
              </div>
              <div
                v-if="autoPlayStopPage !== null"
                class="grid grid-cols-3 items-center gap-4"
              >
                <Label class="text-muted-foreground">종료 페이지</Label>
                <div class="col-span-2 flex items-center gap-2">
                  <Input
                    type="number"
                    :model-value="autoPlayStopPage ?? 1"
                    :min="1"
                    class="w-20"
                    @update:model-value="
                      (val) => store.setAutoPlayStopPage(Number(val) || null)
                    "
                  />
                  <span class="text-muted-foreground text-xs">페이지</span>
                </div>
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </Tooltip>
  </TooltipProvider>
</template>

<style scoped>
* {
  user-select: none;
}
</style>
