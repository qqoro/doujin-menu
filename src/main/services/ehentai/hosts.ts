/** EX 이미지·썸네일 요청에 붙이는 Referer */
export const EH_REFERER = "https://exhentai.org/";

export const galleryUrl = (gid: number, token: string) =>
  `https://exhentai.org/g/${gid}/${token}/`;

const EH_HOSTS = ["ehgt.org", "exhentai.org", "e-hentai.org", "hath.network"];

/** 썸네일·이미지를 EX 세션으로 받아야 하는 주소인지 */
export const isEhImageHost = (url: string): boolean => {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return EH_HOSTS.some((base) => host === base || host.endsWith(`.${base}`));
};
