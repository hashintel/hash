/** @vitest-environment jsdom */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { DslPage } from "./dsl-page";

import type { PetrinautProps } from "@hashintel/petrinaut/ui";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

const editorProps = vi.hoisted(() => ({
  current: undefined as PetrinautProps | undefined,
}));
vi.mock(import("@hashintel/petrinaut/ui"), async (importOriginal) => ({
  ...(await importOriginal()),
  Petrinaut: (props: PetrinautProps) => {
    editorProps.current = props;
    return null;
  },
}));
vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  Link: () => <span />,
}));
vi.mock(import("./dsl-page/dsl-editor"), () => ({ DslEditor: () => <div /> }));

afterEach(cleanup);

test("shows the net read-only, with the menu that exports it", async () => {
  render(<DslPage />);

  await waitFor(() => expect(editorProps.current).toBeDefined());
  expect(editorProps.current).toMatchObject({
    hideNetManagementControls: "except-title",
    readonly: true,
  });
  expect(
    editorProps.current?.plugins?.map((plugin) => plugin.manifest.id),
  ).toEqual(["hash.menu"]);
});
