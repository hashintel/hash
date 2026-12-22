import { describe, expect, it } from "vitest";

import {
  filePathToUri,
  getConstraintDocumentUri,
  getDocumentUri,
  parseConstraintDocumentUri,
  parseDocumentUri,
  uriToFilePath,
  withDocumentText,
} from "./document-uris";
import { createSDCPN } from "./language-service/create-sdcpn.test-helpers";

describe("getDocumentUri", () => {
  it("builds a transition-lambda URI", () => {
    expect(getDocumentUri("transition-lambda", "t1")).toBe(
      "inmemory://sdcpn/transitions/t1/lambda.ts",
    );
  });

  it("builds a transition-kernel URI", () => {
    expect(getDocumentUri("transition-kernel", "t1")).toBe(
      "inmemory://sdcpn/transitions/t1/kernel.ts",
    );
  });

  it("builds a differential-equation URI", () => {
    expect(getDocumentUri("differential-equation", "de1")).toBe(
      "inmemory://sdcpn/differential-equations/de1.ts",
    );
  });

  it("builds a place-visualizer URI", () => {
    expect(getDocumentUri("place-visualizer", "p1")).toBe(
      "inmemory://sdcpn/places/p1/visualizer.jsx",
    );
  });
});

describe("parseDocumentUri", () => {
  it("parses a transition-lambda URI", () => {
    expect(
      parseDocumentUri("inmemory://sdcpn/transitions/t1/lambda.ts"),
    ).toEqual({ itemType: "transition-lambda", itemId: "t1" });
  });

  it("parses a transition-kernel URI", () => {
    expect(
      parseDocumentUri("inmemory://sdcpn/transitions/t1/kernel.ts"),
    ).toEqual({ itemType: "transition-kernel", itemId: "t1" });
  });

  it("parses a differential-equation URI", () => {
    expect(
      parseDocumentUri("inmemory://sdcpn/differential-equations/de1.ts"),
    ).toEqual({ itemType: "differential-equation", itemId: "de1" });
  });

  it("parses a place-visualizer URI", () => {
    expect(
      parseDocumentUri("inmemory://sdcpn/places/p1/visualizer.jsx"),
    ).toEqual({ itemType: "place-visualizer", itemId: "p1" });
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
    expect(uriToFilePath("inmemory://sdcpn/transitions/t1/lambda.ts")).toBe(
      "/transitions/t1/lambda/code.ts",
    );
  });

  it("converts a transition-kernel URI to a file path", () => {
    expect(uriToFilePath("inmemory://sdcpn/transitions/t1/kernel.ts")).toBe(
      "/transitions/t1/kernel/code.ts",
    );
  });

  it("converts a differential-equation URI to a file path", () => {
    expect(
      uriToFilePath("inmemory://sdcpn/differential-equations/de1.ts"),
    ).toBe("/differential_equations/de1/code.ts");
  });

  it("converts a place-visualizer URI to a file path", () => {
    expect(uriToFilePath("inmemory://sdcpn/places/p1/visualizer.jsx")).toBe(
      "/places/p1/visualizer/code.jsx",
    );
  });

  it("returns null for an unknown URI", () => {
    expect(uriToFilePath("inmemory://sdcpn/unknown/foo.ts")).toBeNull();
  });
});

describe("filePathToUri", () => {
  it("converts a transition-lambda file path to a URI", () => {
    expect(filePathToUri("/transitions/t1/lambda/code.ts")).toBe(
      "inmemory://sdcpn/transitions/t1/lambda.ts",
    );
  });

  it("converts a transition-kernel file path to a URI", () => {
    expect(filePathToUri("/transitions/t1/kernel/code.ts")).toBe(
      "inmemory://sdcpn/transitions/t1/kernel.ts",
    );
  });

  it("converts a differential-equation file path to a URI", () => {
    expect(filePathToUri("/differential_equations/de1/code.ts")).toBe(
      "inmemory://sdcpn/differential-equations/de1.ts",
    );
  });

  it("converts a place-visualizer file path to a URI", () => {
    expect(filePathToUri("/places/p1/visualizer/code.jsx")).toBe(
      "inmemory://sdcpn/places/p1/visualizer.jsx",
    );
  });

  it("returns null for an unknown file path", () => {
    expect(filePathToUri("/unknown/foo/code.ts")).toBeNull();
  });
});

describe("roundtrip", () => {
  const cases = [
    { itemType: "transition-lambda" as const, itemId: "t1" },
    { itemType: "transition-kernel" as const, itemId: "t2" },
    { itemType: "differential-equation" as const, itemId: "de1" },
    { itemType: "place-visualizer" as const, itemId: "p1" },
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

describe("withDocumentText", () => {
  const sdcpn = createSDCPN({
    places: [{ id: "p1" }],
    transitions: [
      {
        id: "t1",
        lambdaCode: "return true;",
        transitionKernelCode: "return {};",
      },
      { id: "t2", lambdaCode: "return false;" },
    ],
    differentialEquations: [{ id: "de1", code: "return {};" }],
  });

  it("puts the text in the code the URI names, and leaves the rest as it was", () => {
    const next = withDocumentText(
      sdcpn,
      getDocumentUri("transition-lambda", "t1"),
      "return 1;",
    );
    expect(next?.transitions[0]).toEqual({
      ...sdcpn.transitions[0],
      lambdaCode: "return 1;",
    });
    expect(next?.transitions[1]).toBe(sdcpn.transitions[1]);
    expect(next?.places).toBe(sdcpn.places);
    expect(sdcpn.transitions[0]?.lambdaCode).toBe("return true;");
  });

  it("writes each kind of code a net holds", () => {
    expect(
      withDocumentText(sdcpn, getDocumentUri("transition-kernel", "t1"), "k")
        ?.transitions[0]?.transitionKernelCode,
    ).toBe("k");
    expect(
      withDocumentText(
        sdcpn,
        getDocumentUri("differential-equation", "de1"),
        "d",
      )?.differentialEquations[0]?.code,
    ).toBe("d");
    expect(
      withDocumentText(sdcpn, getDocumentUri("place-visualizer", "p1"), "v")
        ?.places[0]?.visualizerCode,
    ).toBe("v");
  });

  it("writes a visualizer of the net, or of a component, which the check reads too", () => {
    const visualizer = (id: string) => ({ id, name: id, code: "" });
    const withVisualizers = {
      ...sdcpn,
      visualizers: [visualizer("map")],
      components: [
        {
          ...createSDCPN({}),
          id: "c1",
          name: "Stage",
          visualizers: [visualizer("bays")],
        },
      ],
    };
    expect(
      withDocumentText(
        withVisualizers,
        getDocumentUri("net-visualizer", "map"),
        "m",
      )?.visualizers?.[0]?.code,
    ).toBe("m");
    expect(
      withDocumentText(
        withVisualizers,
        getDocumentUri("net-visualizer", "bays"),
        "b",
      )?.components?.[0]?.visualizers?.[0]?.code,
    ).toBe("b");
  });

  it("gives nothing for the code of a component, which the check does not read", () => {
    const withComponent = {
      ...sdcpn,
      components: [
        {
          ...createSDCPN({
            transitions: [{ id: "inner", lambdaCode: "return true;" }],
          }),
          id: "c1",
          name: "Stage",
        },
      ],
    };
    expect(
      withDocumentText(
        withComponent,
        getDocumentUri("transition-lambda", "inner"),
        "return 2;",
      ),
    ).toBeNull();
  });

  it("gives nothing for code the document does not hold", () => {
    expect(
      withDocumentText(sdcpn, getDocumentUri("transition-lambda", "gone"), "x"),
    ).toBeNull();
    expect(
      withDocumentText(sdcpn, getDocumentUri("metric", "m1"), "x"),
    ).toBeNull();
    expect(withDocumentText(sdcpn, "inmemory://sdcpn/unknown", "x")).toBeNull();
  });
});
