/**
 * @vitest-environment jsdom
 */
import { renderHook } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { useDocumentController } from "./use-document-controller";

import type { DocumentRecord, DocumentRepository } from "./document-repository";
import type { SDCPN } from "@hashintel/petrinaut-core";

const record: DocumentRecord = {
  documentId: "local-document",
  title: "Local",
};
const definition: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};
const create = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
const useLibrary = vi.hoisted(() => vi.fn());

vi.mock("./use-library-document-repository", () => ({
  useLibraryDocumentRepository: useLibrary,
}));

beforeEach(() => {
  create.mockReset();
  open.mockReset();
  useLibrary.mockReturnValue({
    records: [record],
    current: record,
    status: { state: "ready" },
    open,
    edit: vi.fn(),
    actions: { create },
  } satisfies DocumentRepository);
});

const mountController = () =>
  renderHook(() =>
    useDocumentController({
      documentId: record.documentId,
      onOpenDocument: vi.fn(),
    }),
  ).result.current.controller;

test("creates through the repository before opening", async () => {
  create.mockResolvedValue(record);

  await mountController().createAndOpen({
    title: "Created locally",
    definition,
  });

  expect(create).toHaveBeenCalledWith({
    title: "Created locally",
    definition,
  });
  expect(open).toHaveBeenCalledWith("local-document");
});

test("opens nothing when the repository refuses the new document", async () => {
  const refusal = new Error("Couldn't save the new net");
  create.mockRejectedValue(refusal);

  await expect(
    mountController().createAndOpen({ title: "Created locally", definition }),
  ).rejects.toBe(refusal);
  expect(open).not.toHaveBeenCalled();
});
