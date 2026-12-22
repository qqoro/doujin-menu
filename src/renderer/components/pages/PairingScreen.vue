<script setup lang="ts">
import { WEB_CLIENT_ID } from "@/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requestPairing } from "@/lib/pairing";
import { IS_SERVER } from "@/lib/runtime";
import { Icon } from "@iconify/vue";
import { computed, ref, watch } from "vue";

const props = defineProps<{ initialError?: string }>();

// 서버에는 연결 코드를 보여 줄 PC 화면이 없어서 비밀번호를 받는다
const usePassword = IS_SERVER;

const code = ref("");
const error = ref(props.initialError ?? "");
const submitting = ref(false);

const canSubmit = computed(() =>
  usePassword ? code.value.length > 0 : /^\d{6}$/.test(code.value),
);

const submit = async () => {
  if (submitting.value || !canSubmit.value) return;
  submitting.value = true;
  error.value = "";
  const result = await requestPairing(
    window.fetch.bind(window),
    WEB_CLIENT_ID,
    code.value,
  );
  if (result.ok) {
    location.reload();
    return;
  }
  submitting.value = false;
  error.value = result.message;
  // 긴 비밀번호를 한 글자 틀렸다고 처음부터 다시 치게 하지 않는다
  if (!usePassword) code.value = "";
};

watch(code, (value) => {
  if (usePassword) return;
  const digits = value.replace(/\D/g, "").slice(0, 6);
  if (digits !== value) code.value = digits;
  else if (digits.length === 6) void submit();
});
</script>

<template>
  <div
    class="bg-background text-foreground flex min-h-dvh items-center justify-center px-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
  >
    <form class="flex w-full max-w-xs flex-col gap-4" @submit.prevent="submit">
      <div class="flex flex-col items-center gap-2 text-center">
        <Icon
          :icon="
            usePassword
              ? 'solar:server-bold-duotone'
              : 'solar:smartphone-2-bold-duotone'
          "
          class="text-primary size-10"
        />
        <h1 class="text-lg font-semibold">
          {{ usePassword ? "서버에 로그인" : "PC와 연결" }}
        </h1>
        <p class="text-muted-foreground text-sm">
          {{
            usePassword
              ? "서버를 띄울 때 정한 비밀번호를 입력하세요."
              : "PC의 동인메뉴판 → 모바일 페이지에 표시된 6자리 코드를 입력하세요."
          }}
        </p>
      </div>
      <Input
        v-if="usePassword"
        v-model="code"
        type="password"
        autocomplete="current-password"
        aria-label="비밀번호"
        class="h-12"
        :disabled="submitting"
        autofocus
      />
      <Input
        v-else
        v-model="code"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="6"
        placeholder="000000"
        aria-label="연결 코드"
        class="h-12 text-center font-mono text-2xl tracking-[0.4em]"
        :disabled="submitting"
        autofocus
      />
      <p v-if="error" class="text-destructive text-center text-sm">
        {{ error }}
      </p>
      <Button type="submit" :disabled="submitting || !canSubmit">
        <Icon
          v-if="submitting"
          icon="solar:refresh-bold-duotone"
          class="size-4 animate-spin"
        />
        {{ usePassword ? "로그인" : "연결" }}
      </Button>
    </form>
  </div>
</template>
