import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestPlatform } from "../../../src/main/platform/test-utils.js";
import { broadcast, broadcastWeb } from "../../../src/main/utils/broadcast.js";

const windowSend = vi.fn();
import { addWebClient } from "../../../src/main/web/eventHub.js";

describe("broadcast", () => {
  let chunks: string[];
  let remove: () => void;

  beforeEach(() => {
    windowSend.mockReset();
    installTestPlatform({ windows: () => [{ send: windowSend }] });
    chunks = [];
    remove = addWebClient({ id: "w", write: (c) => chunks.push(c) });
  });

  afterEach(() => {
    remove();
  });

  it("broadcast는 창과 웹 클라이언트 모두에 보낸다", () => {
    broadcast("books-updated");

    expect(windowSend).toHaveBeenCalledWith("books-updated");
    expect(chunks).toEqual(['data: {"channel":"books-updated"}\n\n']);
  });

  it("열린 창이 여럿이면 전부에 보낸다", () => {
    const viewerSend = vi.fn();
    installTestPlatform({
      windows: () => [{ send: windowSend }, { send: viewerSend }],
    });

    broadcast("download-queue-updated");

    expect(windowSend).toHaveBeenCalledWith("download-queue-updated");
    expect(viewerSend).toHaveBeenCalledWith("download-queue-updated");
  });

  it("창이 하나도 없어도 웹 클라이언트에는 보낸다", () => {
    installTestPlatform({ windows: () => [] });

    broadcast("books-updated");

    expect(chunks).toEqual(['data: {"channel":"books-updated"}\n\n']);
  });

  it("broadcastWeb은 웹 클라이언트에만 보낸다", () => {
    broadcastWeb("library-scan-completed");

    expect(windowSend).not.toHaveBeenCalled();
    expect(chunks).toEqual(['data: {"channel":"library-scan-completed"}\n\n']);
  });
});
