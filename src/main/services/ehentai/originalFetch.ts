/**
 * 원본 링크(/fullimg/...)가 돌려주는 리디렉션 주소만 읽는다.
 *
 * 크롬 fetch의 redirect: "manual"은 Location을 볼 수 없는 opaqueredirect를 돌려줘서
 * net.request의 redirect 이벤트로 읽는다. 따라가지 않으므로 GP가 필요한 경우에도
 * 이 요청 자체로는 아무것도 받지 않는다.
 */
import { net } from "electron";
import { EH_USER_AGENT } from "./client.js";
import {
  classifyOriginalRedirect,
  type OriginalRedirect,
} from "./originals.js";

export const requestOriginalRedirect = (
  url: string,
  session: Electron.Session,
): Promise<OriginalRedirect> =>
  new Promise((resolve, reject) => {
    const request = net.request({
      url,
      session,
      useSessionCookies: true,
      redirect: "manual",
    });
    request.setHeader("User-Agent", EH_USER_AGENT);

    request.on("redirect", (_statusCode, _method, redirectUrl) => {
      resolve(classifyOriginalRedirect(redirectUrl));
      request.abort();
    });
    request.on("response", (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          kind: "denied",
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
      response.on("error", reject);
    });
    request.on("error", reject);
    request.end();
  });
