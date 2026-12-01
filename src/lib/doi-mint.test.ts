import { describe, expect, it, vi } from "vitest";
import { runMint } from "./doi-mint";
import type { ZenodoClient, ZenodoDeposition } from "./zenodo";

const payload = {
  metadata: { title: "T" } as Parameters<typeof runMint>[2]["metadata"],
  files: [
    { name: "hypothesis.json", body: "{}" },
    { name: "hypothesis.md", body: "# T" },
  ],
};

function draft(id: number, files: ZenodoDeposition["files"] = []): ZenodoDeposition {
  return {
    id,
    submitted: false,
    metadata: { prereserve_doi: { doi: `10.5281/zenodo.${id}` } },
    files,
    links: { bucket: `https://zenodo.org/api/files/b${id}` },
  };
}

function fakeClient(initial: ZenodoDeposition) {
  const published = (id: number): ZenodoDeposition => ({
    id,
    submitted: true,
    doi: `10.5281/zenodo.${id}`,
    conceptdoi: "10.5281/zenodo.1",
    links: { html: `https://zenodo.org/records/${id}` },
  });
  return {
    createDeposition: vi.fn(async () => initial),
    newVersionDraft: vi.fn(async () => initial),
    getDeposition: vi.fn(async () => initial),
    deleteFile: vi.fn(async () => {}),
    uploadFile: vi.fn(async () => {}),
    updateMetadata: vi.fn(async () => initial),
    publish: vi.fn(async (id: number) => published(id)),
  } satisfies Record<keyof ZenodoClient, unknown>;
}

describe("runMint", () => {
  it("creates, uploads, describes and publishes a first version", async () => {
    const client = fakeClient(draft(5));
    const progress = vi.fn(async () => {});
    const result = await runMint(
      client as unknown as ZenodoClient,
      { depositionId: null, previousDepositionId: null },
      payload,
      progress,
    );
    expect(client.createDeposition).toHaveBeenCalledOnce();
    expect(client.uploadFile).toHaveBeenCalledTimes(2);
    expect(client.publish).toHaveBeenCalledWith(5);
    expect(progress).toHaveBeenCalledWith({ depositionId: 5, reservedDoi: "10.5281/zenodo.5" });
    expect(result).toEqual({
      depositionId: 5,
      doi: "10.5281/zenodo.5",
      conceptDoi: "10.5281/zenodo.1",
      recordUrl: "https://zenodo.org/records/5",
    });
  });

  it("drafts a new version from the previous record and drops inherited files", async () => {
    const client = fakeClient(draft(9, [{ id: "old", filename: "hypothesis.json" }]));
    await runMint(
      client as unknown as ZenodoClient,
      { depositionId: null, previousDepositionId: 5 },
      payload,
      async () => {},
    );
    expect(client.newVersionDraft).toHaveBeenCalledWith(5);
    expect(client.createDeposition).not.toHaveBeenCalled();
    expect(client.deleteFile).toHaveBeenCalledWith(9, "old");
    expect(client.deleteFile.mock.invocationCallOrder[0]).toBeLessThan(
      client.uploadFile.mock.invocationCallOrder[0],
    );
  });

  it("resumes an already published deposition without re-publishing", async () => {
    const client = fakeClient({
      id: 7,
      submitted: true,
      doi: "10.5281/zenodo.7",
      links: { record_html: "https://zenodo.org/records/7" },
    });
    const result = await runMint(
      client as unknown as ZenodoClient,
      { depositionId: 7, previousDepositionId: null },
      payload,
      async () => {},
    );
    expect(client.getDeposition).toHaveBeenCalledWith(7);
    expect(client.publish).not.toHaveBeenCalled();
    expect(client.uploadFile).not.toHaveBeenCalled();
    expect(result.doi).toBe("10.5281/zenodo.7");
  });
});
