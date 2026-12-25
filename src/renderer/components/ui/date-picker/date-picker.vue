<script setup lang="ts">
import {
  DateFormatter,
  type DateValue,
  getLocalTimeZone,
  parseDate,
  today,
} from "@internationalized/date";
import { Icon } from "@iconify/vue";
import { computed, ref } from "vue";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    placeholder?: string;
    /** 고를 수 있는 가장 이른 날짜 (YYYY-MM-DD) */
    min?: string;
    /** 고를 수 있는 가장 늦은 날짜 (YYYY-MM-DD) */
    max?: string;
  }>(),
  { placeholder: "날짜 선택", min: undefined, max: undefined },
);

/** YYYY-MM-DD 문자열. 빈 문자열은 선택 없음 */
const model = defineModel<string>({ default: "" });

const open = ref(false);

const df = new DateFormatter("ko-KR", { dateStyle: "medium" });

const toDateValue = (value: string | undefined): DateValue | undefined => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  try {
    return parseDate(value);
  } catch {
    return undefined;
  }
};

const selected = computed(() => toDateValue(model.value));
const minValue = computed(() => toDateValue(props.min));
const maxValue = computed(() => toDateValue(props.max));

const label = computed(() =>
  selected.value
    ? df.format(selected.value.toDate(getLocalTimeZone()))
    : props.placeholder,
);

const pick = (value: string) => {
  model.value = value;
  open.value = false;
};

const handleSelect = (value: DateValue | DateValue[] | undefined) => {
  pick(value && !Array.isArray(value) ? value.toString() : "");
};
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button
        variant="outline"
        v-bind="$attrs"
        :class="
          cn(
            'justify-start gap-2 px-2.5 font-normal',
            !selected && 'text-muted-foreground',
          )
        "
      >
        <Icon icon="solar:calendar-bold-duotone" class="size-4 shrink-0" />
        <span class="truncate">{{ label }}</span>
      </Button>
    </PopoverTrigger>
    <PopoverContent class="w-auto p-0" align="start">
      <Calendar
        :model-value="selected"
        :default-placeholder="selected"
        :min-value="minValue"
        :max-value="maxValue"
        locale="ko"
        layout="month-and-year"
        initial-focus
        @update:model-value="handleSelect"
      />
      <div class="flex justify-between border-t p-1">
        <Button
          variant="ghost"
          size="sm"
          :disabled="!selected"
          @click="pick('')"
        >
          지우기
        </Button>
        <Button
          variant="ghost"
          size="sm"
          @click="pick(today(getLocalTimeZone()).toString())"
        >
          오늘
        </Button>
      </div>
    </PopoverContent>
  </Popover>
</template>
