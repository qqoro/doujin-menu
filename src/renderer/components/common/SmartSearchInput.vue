<script setup lang="ts">
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { copyText } from "@/composables/copyText";
import { useLookupData } from "@/composables/useLookupData";
import { findSpacedPrefixTerm, type SpacedPrefixTerm } from "@/lib/searchQuery";
import { Icon } from "@iconify/vue";
import { watchDebounced } from "@vueuse/core";
import type { HTMLAttributes, PropType, StyleValue } from "vue";
import { computed, nextTick, ref, useAttrs, useTemplateRef, watch } from "vue";

/**
 * 루트가 Popover라 DOM 요소가 없다. 그대로 두면 바깥에서 준 속성이 붙을 곳이
 * 없어 전부 사라진다 — 폭 클래스가 날아가면 그리드 안에서 입력칸이 한 칸으로
 * 쪼그라들어 글자가 안 보인다. class/style은 감싸는 div, 나머지는 input으로.
 */
defineOptions({ inheritAttrs: false });

const props = defineProps({
  modelValue: { type: String, default: "" },
  placeholder: { type: String, default: "" },
  /** 복사·붙여넣기·초기화 버튼 표시 여부. 좁은 곳에 넣을 때 끕니다 */
  showActions: { type: Boolean, default: true },
  /**
   * 제안 후보를 걸러내는 조건자.
   *
   * 화면마다 쓸 수 있는 항목이 다릅니다. 예를 들어 차단 태그는 히토미 태그
   * 규칙에 맞는 것만 등록할 수 있는데, 고를 수 없는 걸 목록에 띄워놓고
   * 고르면 에러를 내는 건 좋지 않습니다. 규칙은 쓰는 쪽이 들고 있습니다.
   */
  suggestionFilter: {
    type: Function as PropType<(suggestion: string) => boolean>,
    default: undefined,
  },
});

const emit = defineEmits<{
  "update:modelValue": [value: string];
  /**
   * Enter로 입력을 확정했다. 그 Enter가 타입만 채운 후보("artist:")를 고르는 데
   * 쓰였으면 아직 검색어가 아니므로 보내지 않는다. `@keyup.enter`를 직접 걸면
   * 후보를 채운 같은 키 입력으로 확정까지 돼 버린다.
   */
  submit: [];
}>();

const attrs = useAttrs();

const wrapperAttrs = computed(() => ({
  class: attrs.class as HTMLAttributes["class"],
  style: attrs.style as StyleValue,
}));

const inputAttrs = computed(() =>
  Object.fromEntries(
    Object.entries(attrs).filter(([key]) => key !== "class" && key !== "style"),
  ),
);

// 조건자가 없으면 모두 통과시킵니다
const passesFilter = (suggestion: string) =>
  props.suggestionFilter ? props.suggestionFilter(suggestion) : true;

const clearInput = () => {
  emit("update:modelValue", "");
};

const pasteFromClipboard = async () => {
  emit("update:modelValue", await navigator.clipboard.readText());
};

const copyToClipboard = () => {
  if (props.modelValue) copyText(props.modelValue);
};

const isFocused = ref(false);
const suggestions = ref<string[]>([]);
const activeSuggestionIndex = ref(-1);

const availablePrefixes = [
  "id:",
  "artist:",
  "group:",
  "type:",
  "language:",
  "series:",
  "character:",
  "tag:",
];

const implicitTagPrefixes = ["female:", "male:"];

// 제안 가능한 모든 프리픽스 목록
const allSuggestiblePrefixes = [...availablePrefixes, ...implicitTagPrefixes];

const { artists, tags, series, groups, characters, types, languages } =
  useLookupData();

interface Nameable {
  name: string;
}
interface Typeable {
  type: string;
}

// 미리 computed로 이름 배열 생성 (매 입력마다 map() 호출 방지)
const tagNames = computed(() => tags.value.map((t: Nameable) => t.name));
const artistNames = computed(() => artists.value.map((a: Nameable) => a.name));
const seriesNames = computed(() => series.value.map((s: Nameable) => s.name));
const groupNames = computed(() => groups.value.map((g: Nameable) => g.name));
const characterNames = computed(() =>
  characters.value.map((c: Nameable) => c.name),
);
const typeNames = computed(() => types.value.map((t: Typeable) => t.type));
const languageNames = computed(() =>
  languages.value.map((l: Nameable) => l.name),
);

const currentPrefix = computed(() => {
  const lastSpaceIndex = props.modelValue.lastIndexOf(" ");
  const lastWord = props.modelValue.substring(lastSpaceIndex + 1);
  const colonIndex = lastWord.indexOf(":");
  if (colonIndex > -1) {
    return lastWord.substring(0, colonIndex + 1);
  }
  return "";
});

const currentSearchTerm = computed(() => {
  const lastSpaceIndex = props.modelValue.lastIndexOf(" ");
  return props.modelValue.substring(lastSpaceIndex + 1);
});

// 태그 이름에서 성별 접두사(female:/male:)를 떼어낸 핵심 부분을 반환
const stripGenderPrefix = (name: string): string => {
  for (const p of implicitTagPrefixes) {
    if (name.toLowerCase().startsWith(p)) return name.slice(p.length);
  }
  return name;
};

// 프리픽스 없이 입력한 단어에 대해 모든 메타데이터(태그/작가/그룹/시리즈/캐릭터/타입/언어)에서
// 매칭 후보를 수집한다. 선택 시 검색이 동작하도록 알맞은 프리픽스를 붙여 완성 문자열을 만든다.
const collectDataSuggestions = (
  term: string,
  currentTerms: Set<string>,
): string[] => {
  const MAX_SUGGESTIONS = 30;
  const out: string[] = [];

  const tryPush = (suggestion: string) => {
    if (out.length >= MAX_SUGGESTIONS) return;
    if (currentTerms.has(suggestion.toLowerCase())) return;
    if (out.includes(suggestion)) return;
    if (!passesFilter(suggestion)) return;
    out.push(suggestion);
  };

  // 태그: 성별 접두사를 떼어낸 부분으로 매칭하되,
  // 성별 태그는 저장된 형태 그대로(female:xxx), 일반 태그는 tag: 프리픽스를 붙여 제안
  for (const name of tagNames.value) {
    if (out.length >= MAX_SUGGESTIONS) break;
    const core = stripGenderPrefix(name).toLowerCase();
    if (!core.startsWith(term)) continue;
    const hasGender = core !== name.toLowerCase();
    tryPush(hasGender ? name : `tag:${name}`);
  }

  // 그 외 카테고리: 해당 프리픽스를 붙여 제안
  const categories: { prefix: string; names: string[] }[] = [
    { prefix: "artist:", names: artistNames.value },
    { prefix: "group:", names: groupNames.value },
    { prefix: "series:", names: seriesNames.value },
    { prefix: "character:", names: characterNames.value },
    { prefix: "type:", names: typeNames.value },
    { prefix: "language:", names: languageNames.value },
  ];
  for (const { prefix, names } of categories) {
    for (const name of names) {
      if (out.length >= MAX_SUGGESTIONS) break;
      if (!name.toLowerCase().startsWith(term)) continue;
      tryPush(`${prefix}${name}`);
    }
  }

  return out;
};

const namesByPrefix = (prefix: string): string[] => {
  if (prefix === "artist:") return artistNames.value;
  if (prefix === "group:") return groupNames.value;
  if (prefix === "type:") return typeNames.value;
  if (prefix === "language:") return languageNames.value;
  if (prefix === "series:") return seriesNames.value;
  if (prefix === "character:") return characterNames.value;
  if (prefix === "tag:") return tagNames.value;
  return [];
};

/**
 * 현재 목록이 공백 섞인 이름(`artist:aa bb`)용 제안일 때, 바꿔 끼울 범위의
 * 시작 위치. 이때는 마지막 낱말이 아니라 `artist:aa bb` 전체를 바꿔야 한다.
 */
const spacedStart = ref<number | null>(null);

// 저장된 이름은 공백이 `_`로 바뀌어 있으므로 밑줄 키로 비교해 제안한다
const collectSpacedSuggestions = (
  spaced: SpacedPrefixTerm,
  currentTerms: Set<string>,
): string[] => {
  const MAX_SUGGESTIONS = 30;
  const isGender = implicitTagPrefixes.includes(spaced.prefix);
  // 성별 태그는 `female:big_breasts`처럼 프리픽스까지 붙은 채 저장돼 있다
  const names = isGender ? tagNames.value : namesByPrefix(spaced.prefix);
  const needle = isGender ? `${spaced.prefix}${spaced.key}` : spaced.key;

  const out: string[] = [];
  for (const name of names) {
    if (out.length >= MAX_SUGGESTIONS) break;
    if (!name.toLowerCase().startsWith(needle)) continue;
    const suggestion = isGender ? name : `${spaced.prefix}${name}`;
    if (currentTerms.has(suggestion.toLowerCase())) continue;
    if (out.includes(suggestion)) continue;
    if (!passesFilter(suggestion)) continue;
    out.push(suggestion);
  }
  return out;
};

// 프리픽스 제안 (즉시 반응, 데이터 양이 적어 debounce 불필요)
watch(
  () => props.modelValue,
  (newValue) => {
    const term = currentSearchTerm.value.toLowerCase();
    const prefix = currentPrefix.value;

    // 공백 섞인 이름을 치는 중이면 debounce 쪽 제안을 기다린다
    if (findSpacedPrefixTerm(newValue)) return;

    // 프리픽스가 없고 입력 중일 때만 프리픽스 제안
    if (!prefix && term.length > 0) {
      spacedStart.value = null;
      const currentTerms = new Set(
        newValue
          .toLowerCase()
          .split(" ")
          .filter((s: string) => s.length > 0),
      );
      suggestions.value = allSuggestiblePrefixes
        .filter((p: string) => p.startsWith(term))
        .filter((s: string) => !currentTerms.has(s.toLowerCase()))
        .filter(passesFilter);
      activeSuggestionIndex.value = -1;
    }
  },
);

// 태그/아티스트 제안 (300ms debounce로 타이핑 중 불필요한 연산 방지)
watchDebounced(
  () => props.modelValue,
  (newValue) => {
    const term = currentSearchTerm.value.toLowerCase();
    const prefix = currentPrefix.value;
    const currentTerms = new Set(
      newValue
        .toLowerCase()
        .split(" ")
        .filter((s) => s.length > 0),
    );

    spacedStart.value = null;
    const spaced = findSpacedPrefixTerm(newValue);
    if (spaced) {
      const spacedSuggestions = collectSpacedSuggestions(spaced, currentTerms);
      // 맞는 이름이 없으면 `artist:aa_bb 제목어`처럼 이미 완성된 뒤 제목을
      // 치는 경우일 수 있으니 평소대로 마지막 낱말 제안으로 넘어간다
      if (spacedSuggestions.length > 0) {
        suggestions.value = spacedSuggestions;
        spacedStart.value = spaced.start;
        activeSuggestionIndex.value = -1;
        return;
      }
    }

    if (term.length === 0 && !manualSuggestTrigger.value) {
      suggestions.value = [];
      activeSuggestionIndex.value = -1;
      return;
    }

    const isImplicitTag = implicitTagPrefixes.some((p) => term.startsWith(p));

    let dataToSuggest: string[] = [];
    let searchTerm = term;
    let suggestionPrefix = "";

    if (isImplicitTag) {
      // 암시적 태그 프리픽스가 입력된 경우 (예: 'female:')
      dataToSuggest = tagNames.value;
      searchTerm = term; // 'female:'로 시작하는 전체 태그를 검색
      suggestionPrefix = ""; // 제안은 'female:big_breasts' 형태가 됨
    } else if (prefix) {
      // 명시적 프리픽스가 입력된 경우 (예: 'tag:')
      suggestionPrefix = prefix;
      searchTerm = term.substring(prefix.length);
      dataToSuggest = namesByPrefix(prefix);
    }

    if (dataToSuggest.length > 0) {
      // 검색할 데이터가 있는 경우 (프리픽스가 활성화된 상태)
      const MAX_SUGGESTIONS = 30;
      const filteredSuggestions: string[] = [];

      for (const item of dataToSuggest) {
        if (filteredSuggestions.length >= MAX_SUGGESTIONS) break;
        if (!item.toLowerCase().startsWith(searchTerm)) continue;

        const suggestion = `${suggestionPrefix}${item}`;
        if (currentTerms.has(suggestion.toLowerCase())) continue;
        if (!passesFilter(suggestion)) continue;
        filteredSuggestions.push(suggestion);
      }

      suggestions.value = filteredSuggestions;
    } else if (prefix) {
      // 알 수 없는 프리픽스가 입력된 경우
      suggestions.value = [];
    } else {
      // 프리픽스가 아직 없는 경우: 프리픽스 후보 + 모든 메타데이터 매칭 후보를 함께 제안
      const prefixSuggestions = allSuggestiblePrefixes
        .filter((p: string) => p.startsWith(term))
        .filter((s: string) => !currentTerms.has(s.toLowerCase()))
        .filter(passesFilter);
      suggestions.value = [
        ...prefixSuggestions,
        ...collectDataSuggestions(term, currentTerms),
      ];
    }

    activeSuggestionIndex.value = -1;
  },
  { debounce: 300 },
);

const applySuggestion = (suggestion: string) => {
  const lastSpaceIndex = props.modelValue.lastIndexOf(" ");
  let newInputValue;
  if (spacedStart.value !== null) {
    newInputValue = `${props.modelValue.substring(0, spacedStart.value)}${suggestion}`;
    spacedStart.value = null;
  } else if (lastSpaceIndex > -1) {
    newInputValue = `${props.modelValue.substring(
      0,
      lastSpaceIndex + 1,
    )}${suggestion}`;
  } else {
    newInputValue = suggestion;
  }
  emit("update:modelValue", newInputValue);

  // 커서를 새로 입력된 단어의 끝으로 이동
  // 다음 틱에서 DOM이 업데이트된 후 커서 위치를 설정
  nextTick(() => {
    if (input.value) {
      // 입력 필드를 텍스트의 끝으로 스크롤하여 커서가 보이도록 함
      input.value.focus();
      input.value.goEnd();
    }
  });
  suggestions.value = [];
};

const input = useTemplateRef<typeof Input>("input");

// open을 이쪽에서만 정한다. reka에 넘기지 않으므로 바깥 클릭 같은 reka의
// 닫기 요청은 무시되고, 입력칸 포커스가 빠질 때만 닫힌다
const isSuggestionOpen = computed(
  () => suggestions.value.length > 0 && isFocused.value,
);

const manualSuggestTrigger = ref(false);

const showAllPrefixSuggestions = () => {
  const term = currentSearchTerm.value.toLowerCase();
  const allSuggestiblePrefixes = [...availablePrefixes, ...implicitTagPrefixes];

  spacedStart.value = null;
  suggestions.value = allSuggestiblePrefixes
    .filter((p) => p.startsWith(term))
    .filter(
      (s) =>
        !props.modelValue
          .toLowerCase()
          .split(" ")
          .filter((s) => s.length > 0)
          .includes(s.toLowerCase()),
    )
    .filter(passesFilter);
  activeSuggestionIndex.value = -1;
  manualSuggestTrigger.value = false;
};

const handleKeyDown = (event: KeyboardEvent) => {
  if (event.ctrlKey && event.key === " ") {
    event.preventDefault();
    manualSuggestTrigger.value = true;
    showAllPrefixSuggestions();
    return;
  }

  if (suggestions.value.length > 0) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      activeSuggestionIndex.value = Math.min(
        activeSuggestionIndex.value + 1,
        suggestions.value.length - 1,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      activeSuggestionIndex.value = Math.max(
        activeSuggestionIndex.value - 1,
        0,
      );
    } else if (event.key === "Tab" || event.key === "Enter") {
      if (suggestions.value.length > 0) {
        // suggestions가 있을 때만 처리
        event.preventDefault();
        // 포커스 이동 없이 Tab/Enter를 누르면 첫 번째 아이템을 자동 완성
        const chosen =
          suggestions.value[Math.max(activeSuggestionIndex.value, 0)];
        applySuggestion(chosen);
        if (event.key === "Enter") {
          enterFilledTypeOnly = chosen.endsWith(":");
        }
      }
    }
  }
};

// keydown에서 후보를 채운 Enter의 keyup이 곧바로 이어진다
let enterFilledTypeOnly = false;

const handleEnterUp = () => {
  if (enterFilledTypeOnly) {
    enterFilledTypeOnly = false;
    return;
  }
  emit("submit");
};

const focus = () => {
  input.value?.focus();
};

defineExpose({ focus });
</script>

<template>
  <!-- 후보 목록을 body로 포탈합니다. absolute로 두면 스크롤 컨테이너 안에서 잘립니다 -->
  <Popover :open="isSuggestionOpen">
    <PopoverAnchor as-child>
      <div class="relative w-full" v-bind="wrapperAttrs">
        <Input
          ref="input"
          v-bind="inputAttrs"
          :model-value="props.modelValue"
          :placeholder="placeholder"
          :class="[
            'w-full',
            showActions
              ? props.modelValue.length > 0
                ? 'pr-20'
                : 'pr-12'
              : '',
          ]"
          @update:model-value="emit('update:modelValue', String($event))"
          @keydown="handleKeyDown"
          @keyup.enter="handleEnterUp"
          @focus="isFocused = true"
          @blur="isFocused = false"
        />
        <template v-if="showActions">
          <div
            v-if="props.modelValue.length > 0"
            class="absolute inset-y-0 right-0 flex items-center gap-1 pr-3"
          >
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground p-1 transition-colors"
              @click="clearInput"
            >
              <Icon icon="solar:close-circle-bold-duotone" class="h-5 w-5" />
            </button>
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground p-1 transition-colors"
              @click="copyToClipboard"
            >
              <Icon icon="solar:copy-bold-duotone" class="h-5 w-5" />
            </button>
          </div>
          <div
            v-else
            class="absolute inset-y-0 right-0 flex items-center gap-1 pr-3"
          >
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground p-1 transition-colors"
              @click="pasteFromClipboard"
            >
              <Icon icon="solar:clipboard-text-bold-duotone" class="h-5 w-5" />
            </button>
          </div>
        </template>
      </div>
    </PopoverAnchor>

    <!-- 자동 포커스를 막지 않으면 커서가 입력칸에서 빠져 계속 칠 수 없습니다 -->
    <PopoverContent
      align="start"
      :side-offset="4"
      class="w-(--reka-popover-trigger-width) gap-0 p-1"
      @open-auto-focus.prevent
      @close-auto-focus.prevent
    >
      <ul>
        <li
          v-for="(suggestion, index) in suggestions"
          :key="suggestion"
          class="hover:bg-accent cursor-pointer rounded-md px-3 py-1.5"
          :class="{ 'bg-accent': index === activeSuggestionIndex }"
          @mousedown.prevent
          @click="applySuggestion(suggestion)"
        >
          {{ suggestion }}
        </li>
      </ul>
    </PopoverContent>
  </Popover>
</template>
