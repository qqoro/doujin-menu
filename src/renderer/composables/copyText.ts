import { toast } from "vue-sonner";

/**
 * 클립보드에 복사하고 결과를 토스트로 알린다.
 *
 * 휴대폰 Wi-Fi 접속은 평문 HTTP라 `navigator.clipboard`가 없다. 실패를 삼키면
 * 눌러도 아무 일 없는 버튼이 되므로 실패 토스트를 띄운다.
 */
export const copyText = async (
  text: string,
  message = `${text}가 클립보드에 복사되었습니다.`,
) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message, { duration: 750 });
  } catch {
    toast.error("복사하지 못했습니다.");
  }
};
