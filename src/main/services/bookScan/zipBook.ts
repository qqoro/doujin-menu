import fs from "fs/promises";
import yauzl from "yauzl";
import { log as console } from "../../platform/index.js";
import { isImageFile } from "../../utils/imageFiles.js";
import { readZipPage } from "../../utils/zipPages.js";
import {
  fingerprintFromZipEntries,
  type ZipImageEntry,
} from "../bookFingerprint/fingerprint.js";

// 엔트리 순서상 첫 이미지를 쓰면 압축 순서에 따라 표지가 1페이지와 어긋난다.
export async function extractCoverFromZip(
  zipPath: string,
  outputPath: string,
): Promise<string | null> {
  const page = await readZipPage(zipPath, 0);

  if (!page) {
    console.log(`[Main] ${zipPath}에서 적합한 커버 이미지를 찾지 못했습니다.`);
    return null;
  }

  await fs.writeFile(outputPath, page.buffer);
  return outputPath;
}

// ZIP 파일을 한 번 열어 info.txt 내용, 이미지 개수, 내용 지문을 단일 엔트리 순회로 동시에 수집한다.
export async function extractInfoTxtAndImageCountFromZip(
  zipPath: string,
): Promise<{
  infoTxt: string | null;
  imageCount: number;
  fingerprint: string | null;
}> {
  return new Promise((resolve) => {
    let imageCount = 0;
    const imageEntries: ZipImageEntry[] = [];
    let infoTxt: string | null = null;
    let infoFound = false; // info.txt 엔트리를 발견했는지 여부
    let infoStreamDone = false; // info.txt 읽기 스트림이 완료(성공/실패)되었는지 여부
    let entriesEnded = false; // 엔트리 순회가 끝났는지 여부
    let resolved = false;
    // zipfile은 open 콜백에서 할당되므로 클로저 외부에서 참조하기 위한 변수
    let openedZipfile: yauzl.ZipFile | null = null;

    // 두 조건(엔트리 순회 종료 + info.txt 처리 완료)이 모두 충족되면 resolve.
    // info.txt가 없는 경우에는 엔트리 순회 종료만으로 충분하다.
    const finish = () => {
      if (resolved) return;
      if (entriesEnded && (infoStreamDone || !infoFound)) {
        resolved = true;
        if (openedZipfile) {
          try {
            openedZipfile.close();
          } catch {
            // 이미 닫혀 있거나 닫기 불가능한 경우 무시
          }
        }
        resolve({
          infoTxt,
          imageCount,
          fingerprint: fingerprintFromZipEntries(imageEntries),
        });
      }
    };

    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err) {
        console.error(`[Main] ZIP 파일 열기 오류 ${zipPath}:`, err);
        return resolve({ infoTxt: null, imageCount: 0, fingerprint: null });
      }
      openedZipfile = zipfile;

      zipfile.on("entry", (entry) => {
        // 이미지 개수 카운트 (처음부터 끝까지 모든 엔트리 누적)
        if (!entry.fileName.endsWith("/") && isImageFile(entry.fileName)) {
          imageCount++;
          imageEntries.push({
            fileName: entry.fileName,
            size: entry.uncompressedSize,
            crc32: entry.crc32,
          });
        }

        // info.txt를 발견하면 백그라운드로 읽기 시작하고, 순회는 멈추지 않고 계속 진행.
        // 읽기 스트림 완료를 기다리지 않고 바로 다음 엔트리로 넘어간다.
        if (entry.fileName === "info.txt" && !infoFound) {
          infoFound = true;
          console.log(`[Main] ZIP에서 info.txt 발견: ${zipPath}`);
          zipfile.openReadStream(entry, (readErr, readStream) => {
            if (readErr) {
              console.error(
                `[Main] ZIP에서 info.txt 읽기 오류 ${zipPath}:`,
                readErr,
              );
              infoStreamDone = true;
              finish();
              return;
            }
            let fileContent = "";
            readStream.on("data", (chunk) => (fileContent += chunk.toString()));
            readStream.on("end", () => {
              infoTxt = fileContent;
              infoStreamDone = true;
              console.log(`[Main] ZIP에서 info.txt 내용 추출 성공: ${zipPath}`);
              finish();
            });
            readStream.on("error", (readErr) => {
              console.error(
                `[Main] ZIP에서 info.txt 스트림 읽기 오류 ${zipPath}:`,
                readErr,
              );
              infoStreamDone = true;
              finish();
            });
          });
        }

        // 다음 엔트리로 진행 (info.txt 읽기 완료와 무관하게 계속 순회)
        zipfile.readEntry();
      });

      zipfile.on("end", () => {
        entriesEnded = true;
        finish();
      });

      zipfile.on("error", (zipErr) => {
        console.error(`[Main] ZIP 파일 처리 중 오류 ${zipPath}:`, zipErr);
        if (!resolved) {
          resolved = true;
          try {
            zipfile.close();
          } catch {
            // 이미 닫혀 있는 경우 무시
          }
          // 목록을 끝까지 읽지 못했으니 지문은 만들지 않는다
          resolve({ infoTxt, imageCount, fingerprint: null });
        }
      });

      zipfile.readEntry(); // 엔트리 읽기 시작
    });
  });
}
