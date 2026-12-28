import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioProvider, useStudio } from "@/components/studio/store";
import { useUploading } from "@/components/studio/generator";
import { uploadFile, uploadPercent, uploadTicket } from "@/lib/upload";
import type { UserAsset } from "@/lib/studio";

const file = (name = "photo.png") => new File(["12345678"], name, { type: "image/png" });

describe("upload progress", () => {
  it("runs from 0 to 100 and never past it", () => {
    expect(uploadPercent(0, 200)).toBe(0);
    expect(uploadPercent(50, 200)).toBe(25);
    expect(uploadPercent(199, 200)).toBe(99);
    expect(uploadPercent(200, 200)).toBe(100);
    expect(uploadPercent(300, 200)).toBe(100);
    expect(uploadPercent(10, 0)).toBe(0);
  });

  it("accepts only https or same-site addresses from the storage endpoint", () => {
    expect(uploadTicket({ uploadUrl: "https://bucket.example.com/put", url: "/media/a.png", headers: { "Content-Type": "image/png", bad: 1 } })).toEqual({ uploadUrl: "https://bucket.example.com/put", url: "/media/a.png", headers: { "Content-Type": "image/png" } });
    for (const bad of [null, {}, { uploadUrl: "http://bucket.example.com/put", url: "/a" }, { uploadUrl: "/put", url: "javascript:alert(1)" }, { uploadUrl: "//evil.test/put", url: "/a" }]) expect(() => uploadTicket(bad)).toThrow("upload_failed");
  });
});

describe("upload without storage connected", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("keeps the file local, reaches 100% and contacts no server", async () => {
    vi.stubEnv("VITE_UPLOAD_ENDPOINT", "");
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const seen: number[] = [];
    await expect(uploadFile(file(), (percent) => seen.push(percent), new AbortController().signal)).resolves.toBeNull();
    expect(seen.at(-1)).toBe(100);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("fails when the storage endpoint refuses the file", async () => {
    vi.stubEnv("VITE_UPLOAD_ENDPOINT", "/api/uploads");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403 }));
    await expect(uploadFile(file(), () => {}, new AbortController().signal)).rejects.toThrow("upload_failed");
  });
});

describe("upload to connected storage", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("shows the real percent sent, reaches 100 only once storage confirms, and returns the stored address", async () => {
    vi.stubEnv("VITE_UPLOAD_ENDPOINT", "/api/uploads");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ uploadUrl: "https://bucket.example.com/put", url: "/media/a.png" }) }));
    let sent: FakeXhr | undefined;
    class FakeXhr {
      status = 0; upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
      onload?: () => void; onerror?: () => void; onabort?: () => void;
      open() {} setRequestHeader() {} abort() { this.onabort?.(); }
      send() { sent = this; }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const seen: number[] = [];
    const done = uploadFile(file(), (percent) => seen.push(percent), new AbortController().signal);
    await waitFor(() => expect(sent).toBeDefined());
    sent!.upload.onprogress?.({ lengthComputable: true, loaded: 4, total: 8 });
    sent!.upload.onprogress?.({ lengthComputable: true, loaded: 8, total: 8 });
    expect(seen).toEqual([50, 99]);
    sent!.status = 200; sent!.onload?.();
    await expect(done).resolves.toBe("/media/a.png");
    expect(seen).toEqual([50, 99, 100]);
  });
});

describe("references while uploading", () => {
  const wrapper = ({ children }: { children: ReactNode }) => <StudioProvider>{children}</StudioProvider>;
  let finish: (url: string | null) => void;
  let fail: () => void;
  let report: (percent: number) => void;
  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:local" }));
    vi.spyOn(window, "XMLHttpRequest").mockImplementation(() => { throw new Error("not used"); });
    vi.stubEnv("VITE_UPLOAD_ENDPOINT", "");
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  const setup = () => {
    // A file whose reading is controlled by the test stands in for a slow upload.
    const slow = file();
    Object.defineProperty(slow, "stream", { value: () => ({ getReader: () => ({
      cancel: async () => {},
      read: () => new Promise((resolve, reject) => {
        report = (percent) => resolve({ done: false, value: { byteLength: (slow.size * percent) / 100 } });
        finish = () => resolve({ done: true, value: undefined });
        fail = () => reject(new Error("broken"));
      }),
    }) }) });
    const hook = renderHook(() => { const studio = useStudio(); return { studio, uploading: useUploading(studio.assets) }; }, { wrapper });
    let created: UserAsset[] = [];
    act(() => { created = hook.result.current.studio.uploadAssets([{ file: slow, kind: "image" }]); });
    return { hook, id: created[0]!.id };
  };

  it("blocks generating until the file is fully uploaded", async () => {
    const { hook, id } = setup();
    expect(hook.result.current.studio.uploads[id]).toBe(0);
    expect(hook.result.current.uploading).toBe(true);
    await act(async () => { report(50); });
    await waitFor(() => expect(hook.result.current.studio.uploads[id]).toBe(50));
    expect(hook.result.current.uploading).toBe(true);
    await act(async () => { finish(null); });
    await waitFor(() => expect(hook.result.current.uploading).toBe(false));
    expect(hook.result.current.studio.uploads[id]).toBeUndefined();
    expect(hook.result.current.studio.assets).toHaveLength(1);
  });

  it("keeps a failed file blocked until it is removed", async () => {
    const { hook, id } = setup();
    await act(async () => { fail(); });
    await waitFor(() => expect(hook.result.current.studio.uploads[id]).toBe("failed"));
    expect(hook.result.current.uploading).toBe(true);
    act(() => hook.result.current.studio.removeAsset(id));
    expect(hook.result.current.uploading).toBe(false);
  });
});
