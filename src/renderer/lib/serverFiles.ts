/** 서버가 만들어 내려보내는 파일의 주소 */
export const serverDownloadUrl = (
  name: string,
  params: Record<string, string> = {},
): string => {
  const query = new URLSearchParams(params).toString();
  return `/api/download/${encodeURIComponent(name)}${query ? `?${query}` : ""}`;
};

/** 브라우저의 내려받기로 넘긴다. 파일 이름은 서버가 정한다 */
export function downloadFromServer(
  name: string,
  params?: Record<string, string>,
): void {
  const link = document.createElement("a");
  link.href = serverDownloadUrl(name, params);
  link.download = "";
  link.click();
}

/** 파일 하나를 서버에 올린다. 서버가 거절하면 그 문구로 던진다 */
export async function uploadToServer(
  name: string,
  file: Blob,
  clientId: string,
  fetchFn: typeof fetch = window.fetch.bind(window),
): Promise<unknown> {
  const res = await fetchFn(`/api/upload/${encodeURIComponent(name)}`, {
    method: "POST",
    headers: {
      "content-type": "application/octet-stream",
      "x-client-id": clientId,
    },
    body: file,
  });
  const body = (await res.json().catch(() => ({}))) as {
    result?: unknown;
    error?: string;
  };
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body.result;
}
