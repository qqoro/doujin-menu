<script setup lang="ts">
import { ipcRenderer } from "@/api";
import DevicesCard from "@/components/feature/mobile/DevicesCard.vue";
import { useQuery } from "@tanstack/vue-query";
import { toast } from "vue-sonner";
import PageHeader from "../layout/PageHeader.vue";

// 서버에 로그인한 브라우저들. 지금 쓰는 기기를 해제하면 다음 요청이 401이 되어 로그인 화면으로 돌아간다
const { data: devices, refetch } = useQuery({
  queryKey: ["server-devices"],
  queryFn: () => ipcRenderer.invoke("get-server-devices"),
});

const revoke = async (id: string) => {
  const result = await ipcRenderer.invoke("revoke-mobile-device", id);
  if (!result.success && result.error) toast.error(result.error);
  void refetch();
};
</script>

<template>
  <div class="flex flex-col gap-6">
    <PageHeader icon="solar:devices-bold-duotone" title="연결된 기기" />
    <DevicesCard :devices="devices ?? []" @revoke="revoke" />
  </div>
</template>
