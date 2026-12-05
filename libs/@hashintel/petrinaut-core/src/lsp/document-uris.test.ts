import { describe, expect, it } from "vitest";

import {
  filePathToUri,
  getConstraintDocumentUri,
  getDocumentUri,
  parseConstraintDocumentUri,
  parseDocumentUri,
  uriToFilePath,
} from "./document-uris";

describe("getDocumentUri", () => {
  it("builds a transition-lambda URI", () => {
    expect(getDocumentUri("transition-lambda", "Serve")).toBe(
      "inmemory://sdcpn/transitions/Serve/lambda.ts",
    );
  });

  it("builds a transition-kernel URI", () => {
    expect(getDocumentUri("transition-kernel", "Serve")).toBe(
      "inmemory://sdcpn/transitions/Serve/kernel.ts",
    );
  });

  it("builds a differential-equation URI", () => {
    expect(getDocumentUri("differential-equation", "Drift")).toBe(
      "inmemory://sdcpn/differential-equations/Drift.ts",
    );
  });

  it("builds a place-visualizer URI", () => {
    expect(getDocumentUri("place-visualizer", "Queue")).toBe(
      "inmemory://sdcpn/places/Queue/visualizer.jsx",
    );
  });
});

describe("parseDocumentUri", () => {
  it("parses a transition-lambda URI", () => {
    expect(
      parseDocumentUri("inmemory://sdcpn/transitions/Serve/lambda.ts"),
    ).toEqual({ itemType: "transition-lambda", itemId: "Serve" });
  });

  it("parses a transition-kernel URI", () => {
    expect(
      parseDocumentUri("inmemory://sdcpn/transitions/Serve/kernel.ts"),
    ).toEqual({ itemType: "transition-kernel", itemId: "Serve" });
  });

  it("parses a differential-equation URI", () => {
    expect(
      parseDocumentUri("inmemory://sdcpn/differential-equations/Drift.ts"),
    ).toEqual({ itemType: "differential-equation", itemId: "Drift" });
  });

  it("parses a place-visualizer URI", () => {
    expect(
      parseDocumentUri("inmemory://sdcpn/places/Queue/visualizer.jsx"),
    ).toEqual({ itemType: "place-visualizer", itemId: "Queue" });
  });

  it("returns null for an unknown URI", () => {
    expect(parseDocumentUri("inmemory://sdcpn/unknown/foo.ts")).toBeNull();
  });

  it("returns null for a completely unrelated string", () => {
    expect(parseDocumentUri("https://example.com")).toBeNull();
  });
});

describe("uriToFilePath", () => {
  it("converts a transition-lambda URI to a file path", () => {
    expect(uriToFilePath("inmemory://sdcpn/transitions/Serve/lambda.ts")).toBe(
      "/transitions/Serve/lambda/code.ts",
    );
  });

  it("converts a transition-kernel URI to a file path", () => {
    expect(uriToFilePath("inmemory://sdcpn/transitions/Serve/kernel.ts")).toBe(
      "/transitions/Serve/kernel/code.ts",
    );
  });

  it("converts a differential-equation URI to a file path", () => {
    expect(
      uriToFilePath("inmemory://sdcpn/differential-equations/Drift.ts"),
    ).toBe("/differential_equations/Drift/code.ts");
  });

  it("converts a place-visualizer URI to a file path", () => {
    expect(uriToFilePath("inmemory://sdcpn/places/Queue/visualizer.jsx")).toBe(
      "/places/Queue/visualizer/code.jsx",
    );
  });

  it("returns null for an unknown URI", () => {
    expect(uriToFilePath("inmemory://sdcpn/unknown/foo.ts")).toBeNull();
  });
});

describe("filePathToUri", () => {
  it("converts a transition-lambda file path to a URI", () => {
    expect(filePathToUri("/transitions/Serve/lambda/code.ts")).toBe(
      "inmemory://sdcpn/transitions/Serve/lambda.ts",
    );
  });

  it("converts a transition-kernel file path to a URI", () => {
    expect(filePathToUri("/transitions/Serve/kernel/code.ts")).toBe(
      "inmemory://sdcpn/transitions/Serve/kernel.ts",
    );
  });

  it("converts a differential-equation file path to a URI", () => {
    expect(filePathToUri("/differential_equations/Drift/code.ts")).toBe(
      "inmemory://sdcpn/differential-equations/Drift.ts",
    );
  });

  it("converts a place-visualizer file path to a URI", () => {
    expect(filePathToUri("/places/Queue/visualizer/code.jsx")).toBe(
      "inmemory://sdcpn/places/Queue/visualizer.jsx",
    );
  });

  it("returns null for an unknown file path", () => {
    expect(filePathToUri("/unknown/foo/code.ts")).toBeNull();
  });
});

describe("roundtrip", () => {
  const cases = [
    { itemType: "transition-lambda" as const, itemId: "Serve" },
    { itemType: "transition-kernel" as const, itemId: "Leave" },
    { itemType: "differential-equation" as const, itemId: "Drift" },
    { itemType: "place-visualizer" as const, itemId: "Queue" },
  ];

  it.for(cases)(
    "URI → filePath → URI roundtrips for $itemType",
    ({ itemType, itemId }) => {
      const uri = getDocumentUri(itemType, itemId);
      const filePath = uriToFilePath(uri);
      expect(filePath).not.toBeNull();
      expect(filePathToUri(filePath!)).toBe(uri);
    },
  );

  it.for(cases)(
    "URI → parse → rebuild roundtrips for $itemType",
    ({ itemType, itemId }) => {
      const uri = getDocumentUri(itemType, itemId);
      const parsed = parseDocumentUri(uri);
      expect(parsed).not.toBeNull();
      expect(getDocumentUri(parsed!.itemType, parsed!.itemId)).toBe(uri);
    },
  );
});

describe("constraint document URIs", () => {
  const uri = "inmemory://sdcpn/_temp/constraints/draft-1/code.ts";
  const filePath = "/_temp/constraints/draft-1/code.ts";

  it("builds the URI from the session id", () => {
    expect(getConstraintDocumentUri("draft-1")).toBe(uri);
  });

  it("parses the session id back from the URI", () => {
    expect(parseConstraintDocumentUri(uri)).toEqual({ sessionId: "draft-1" });
    expect(
      parseConstraintDocumentUri("inmemory://sdcpn/_temp/metrics/m1/code.ts"),
    ).toBeNull();
  });

  it("round-trips through the virtual file path", () => {
    expect(uriToFilePath(uri)).toBe(filePath);
    expect(filePathToUri(filePath)).toBe(uri);
  });
});
