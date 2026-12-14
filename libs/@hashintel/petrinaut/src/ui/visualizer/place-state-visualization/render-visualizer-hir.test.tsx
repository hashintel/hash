import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buildVisualizerContext } from "@hashintel/petrinaut-core";
import {
  deploymentPipelineSDCPN,
  probabilisticSatellitesSDCPN,
  supplyChainProfit,
  supplyChainWithDisruption,
} from "@hashintel/petrinaut-core/examples";
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { renderVisualizerHir } from "./render-visualizer-hir";
import { sampleParameters, sampleTokens } from "./visualizer-parity-fixture";
import fixture from "./visualizer-parity.fixture.json";

import type {
  HirVisualizerContext,
  SDCPN,
  VisualizerScene,
} from "@hashintel/petrinaut-core";
import type { ReactElement } from "react";

const context: HirVisualizerContext = {
  surface: "visualizer",
  parameters: [],
  elements: [{ name: "x", type: "real" }],
};

const render = (
  code: string,
  tokens: Record<string, number | boolean | bigint | string>[] = [{ x: 1 }],
  lowerContext = context,
  parameters: Record<string, number | boolean> = {},
) => {
  const lowered = lowerVisualizerToHir(code, lowerContext);
  if (!lowered.ok) {
    throw new Error(lowered.diagnostics.map((item) => item.message).join("; "));
  }
  return renderToStaticMarkup(
    renderVisualizerHir(lowered.view, { tokens }, parameters, {
      width: 400,
      height: 240,
    }),
  );
};

describe("renderVisualizerHir", () => {
  it.each([
    (body: string) => body,
    (body: string) =>
      `export default Visualization(({ tokens }) => { ${body} });`,
  ])(
    "keeps legacy SVG backgrounds and drawing attributes while owning its size",
    (wrap) => {
      const markup = render(
        wrap(
          `return <svg viewBox="0 0 400 200" width={800} height={400} fill="red" style={{ width: "100%", borderRadius: "6px", backgroundColor: "#ecfeff" }}><circle cx={tokens[0].x} r={5} /></svg>;`,
        ),
      );
      expect(markup).toContain('width="100%" height="100%"');
      expect(markup).toContain('viewBox="0 -20 400 240"');
      expect(markup).toContain('fill="red"');
      expect(markup).toContain("background-color:#ecfeff");
      expect(markup).not.toContain("border-radius");
      expect(markup).toContain('<circle cx="1" r="5"></circle>');
    },
  );

  it("hands a scene to the 3D viewport as data, with the models its code declares", () => {
    const lowered = lowerVisualizerToHir(
      `return (
        <Visualizer.Scene navigation="orbit" models={{ Crate: "/models/crate.glb" }}>
          {tokens.map((token, index) => (
            <group key={index} position={[token.x, 0, 0]}>
              <sphere radius={0.5} color="#2563eb" />
              <model name="Crate" size={2} />
            </group>
          ))}
        </Visualizer.Scene>
      );`,
      context,
    );
    if (!lowered.ok) {
      throw new Error(lowered.diagnostics.map((item) => item.message).join());
    }
    const draw = (x: number) =>
      renderVisualizerHir(
        lowered.view,
        { tokens: [{ x }] },
        {},
        { width: 400, height: 240 },
      ) as ReactElement<{
        scene: VisualizerScene;
        models: ReadonlyMap<string, string>;
      }>;

    const { scene, models } = draw(3).props;
    expect(scene.options.navigation).toBe("orbit");
    expect(scene.nodes).toEqual([
      expect.objectContaining({
        kind: "group",
        position: [3, 0, 0],
        children: [
          expect.objectContaining({ kind: "sphere", radius: 0.5 }),
          expect.objectContaining({ kind: "model", name: "Crate", size: 2 }),
        ],
      }),
    ]);
    expect([...models]).toEqual([["Crate", "/models/crate.glb"]]);
    // The table is the code's, so every frame carries the same one.
    expect(draw(4).props.models).toBe(models);
  });

  it("refuses in a scene a value its code could not be checked for", () => {
    expect(() =>
      render(
        `return <Visualizer.Scene><box position={tokens.map((token) => token.x)} /></Visualizer.Scene>;`,
      ),
    ).toThrow("`position` of `<box>` takes three numbers");
  });

  it("retains nested SVG viewports in existing drawings", () => {
    expect(
      render(
        'return <svg><svg x={10} viewBox="0 0 20 20" style={{ width: 20, height: 20, overflow: "hidden" }}><circle r={4} /></svg></svg>;',
      ),
    ).toContain(
      '<svg x="10" viewBox="0 0 20 20" style="width:20px;height:20px;overflow:hidden">',
    );
  });

  it("owns SVG dimensions, preserves proportions, and fills the window background", () => {
    const markup = render(
      'return <Visualizer.Svg viewBox="0 0 400 200" backgroundColor="#eff6ff"><circle r={10} /></Visualizer.Svg>;',
    );
    expect(markup).toContain(
      'width="100%" height="100%" viewBox="0 -20 400 240" preserveAspectRatio="xMidYMid meet"',
    );
    expect(markup).toContain("background-color:#eff6ff");
    expect(markup).not.toContain('role="img"');
  });
  it("omits a null legacy viewBox and still validates computed legacy paint", () => {
    expect(
      render(
        'return <svg viewBox={tokens.length > 5 ? "0 0 20 20" : null} />;',
      ),
    ).toContain('viewBox="0 0 400 240"');
    expect(() =>
      render(
        'return <svg style={{ background: "url(https://example.com/" + tokens.length + ")" }} />;',
      ),
    ).toThrow(/unsupported CSS or an external resource/u);
  });

  describe("draws every example visualizer", () => {
    const examples = new Map<string, SDCPN>(
      [
        probabilisticSatellitesSDCPN,
        deploymentPipelineSDCPN,
        supplyChainWithDisruption,
        supplyChainProfit,
      ].map((example) => [example.title, example.petriNetDefinition]),
    );
    it.for(fixture)(
      "$example / $place",
      ({ example, place, markup: previousMarkup }) => {
        const sdcpn = examples.get(example)!;
        const placeDefinition = sdcpn.places.find(
          (candidate) => candidate.name === place,
        )!;
        const color = sdcpn.types.find(
          (type) => type.id === placeDefinition.colorId,
        )!;
        const markup = render(
          placeDefinition.visualizerCode!,
          sampleTokens(color),
          buildVisualizerContext(sdcpn, placeDefinition),
          sampleParameters(sdcpn),
        );
        expect(markup).toContain("<svg");
        expect(markup).not.toContain("NaN");
        if (example === deploymentPipelineSDCPN.title) {
          const drawing = (value: string) =>
            value.match(/<svg[^>]*>([\s\S]*?)<\/svg>/u)?.[1];
          expect(drawing(markup)).toBe(drawing(previousMarkup));
        }
      },
    );
  });

  it("renders fragments, keys, booleans and nested arrays as React does", () => {
    expect(
      render(
        `return <Visualizer.Svg><>
    {tokens.map((token, index) => <circle key={index} cx={token.x} />)}
    {false}
    {null}
    <text>{tokens.length}{" "}items</text>
  </></Visualizer.Svg>;`,
        [{ x: 1 }, { x: 2 }],
      ),
    ).toContain(
      '<circle cx="1"></circle><circle cx="2"></circle><text>2 items</text>',
    );
  });

  it("refuses a remote url computed at run time", () => {
    expect(() =>
      render(
        `return <Visualizer.Svg><rect fill={"url(https://x.test/?" + tokens.length + ")"} /></Visualizer.Svg>;`,
      ),
    ).toThrow(/url\(#id\)/u);
  });

  it.each([
    'backgroundColor={"url(https://x.test/?" + tokens.length + ")"}',
    'viewBox={"0 0 " + (tokens.length - 1) + " 20"}',
    'navigation={tokens.length > 5 ? "pan-zoom" : "invalid"}',
  ])("validates computed root properties: %s", (attribute) => {
    expect(() => render(`return <Visualizer.Svg ${attribute} />;`)).toThrow();
  });

  it.each(["Visualizer.Svg"])(
    "refuses a forged nested %s even when compilation was bypassed",
    (tag) => {
      const lowered = lowerVisualizerToHir(
        "return <Visualizer.Svg><circle /></Visualizer.Svg>;",
        context,
      );
      if (!lowered.ok || lowered.view.body.kind !== "element")
        throw new Error("Expected a lowered root");
      const child = lowered.view.body.children[0];
      if (child?.kind !== "element")
        throw new Error("Expected an element child");
      const view = {
        ...lowered.view,
        body: { ...lowered.view.body, children: [{ ...child, tag }] },
      };
      expect(() =>
        renderVisualizerHir(
          view,
          { tokens: [] },
          {},
          { width: 400, height: 200 },
        ),
      ).toThrow(/cannot be drawn/u);
    },
  );

  describe("refuses a resource computed from tokens and parameters", () => {
    const privateContext: HirVisualizerContext = {
      surface: "visualizer",
      parameters: [{ name: "secret", type: "real" }],
      elements: [{ name: "x", type: "real" }],
    };
    // The placeholders belong to the visualizer source, which interpolates them.
    const destination =
      // eslint-disable-next-line no-template-curly-in-string -- see above
      "https://visualizer-probe.invalid/?token=${token.x}&parameter=${parameters.secret}";

    it.for([
      {
        case: "image-set()",
        style: `background: \`image-set("${destination}" 1x)\``,
      },
      {
        case: "-webkit-image-set() with url()",
        style: `background: \`-webkit-image-set(url(${destination}) 1x)\``,
      },
      {
        case: "image-set() layered after a gradient",
        style: `background: \`linear-gradient(red, blue), image-set("${destination}" 1x)\``,
      },
      {
        case: "image()",
        style: `background: \`image("${destination}")\``,
      },
      {
        case: "cross-fade()",
        style: `background: \`cross-fade(url(${destination}) 50%, red)\``,
      },
      {
        case: "an escaped url()",
        style: `background: \`u\\\\72l("${destination}")\``,
      },
      {
        case: "a function name assembled at run time",
        style: `background: "image" + "-set(" + \`"${destination}" 1x)\``,
      },
      {
        case: "a var() fallback",
        style: `background: \`var(--missing, url(${destination}))\``,
      },
    ])("$case", ({ style }) => {
      const code = `return <Visualizer.Svg>
    {tokens.map((token) => <rect key={token.x} style={{ ${style} }} />)}
  </Visualizer.Svg>;`;
      const lowered = lowerVisualizerToHir(code, privateContext);
      expect(
        lowered.ok ? [] : lowered.diagnostics.map((item) => item.message),
      ).toEqual([]);
      if (!lowered.ok) {
        return;
      }
      expect(() =>
        renderVisualizerHir(
          lowered.view,
          { tokens: [{ x: 731 }] },
          { secret: 42 },
          { width: 400, height: 240 },
        ),
      ).toThrow(
        /`background` contains unsupported CSS or an external resource/u,
      );
    });

    it.for(["fill", "mask", "cursor"])("in %s", (name) => {
      const attribute =
        name === "cursor"
          ? `style={{ cursor: \`url(${destination}) 0 0, auto\` }}`
          : `${name}={\`url(${destination})\`}`;
      const code = `return <Visualizer.Svg>
    {tokens.map((token) => <rect key={token.x} ${attribute} />)}
  </Visualizer.Svg>;`;
      const lowered = lowerVisualizerToHir(code, privateContext);
      expect(lowered.ok).toBe(true);
      if (!lowered.ok) {
        return;
      }
      expect(() =>
        renderVisualizerHir(
          lowered.view,
          { tokens: [{ x: 731 }] },
          { secret: 42 },
          { width: 400, height: 240 },
        ),
      ).toThrow(`\`${name}\` contains unsupported CSS or an external resource`);
    });

    it.each([
      {
        root: "Visualizer.Svg",
        attribute: "backgroundColor={paint}",
        module: false,
      },
      {
        root: "svg",
        attribute: "style={{ background: paint }}",
        module: false,
      },
      { root: "svg", attribute: "style={{ background: paint }}", module: true },
    ])(
      "validates $root root backgrounds (module: $module)",
      ({ root, attribute, module }) => {
        const body = `const paint = \`image-set("${destination.replace("token.x", "tokens[0].x")}" 1x)\`; return <${root} ${attribute} />;`;
        const code = module
          ? `export default Visualization(({ tokens, parameters }) => { ${body} });`
          : body;
        const lowered = lowerVisualizerToHir(code, privateContext);
        if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
        expect(() =>
          renderVisualizerHir(
            lowered.view,
            { tokens: [{ x: 731 }] },
            { secret: 42 },
            { width: 400, height: 240 },
          ),
        ).toThrow(/unsupported CSS or an external resource/u);
      },
    );
  });

  it("draws computed gradients, transforms and fragment references", () => {
    expect(
      render(
        `return <Visualizer.Svg><g transform={\`rotate(\${tokens.length * 10} 5 5)\`}>
    <rect
      fill={\`url(#gradient-\${tokens.length})\`}
      style={{ background: \`linear-gradient(90deg, rgba(0, 0, 0, \${tokens.length / 2}), #fff)\` }}
    />
  </g></Visualizer.Svg>;`,
      ),
    ).toContain(
      '<g transform="rotate(10 5 5)"><rect fill="url(#gradient-1)" style="background:linear-gradient(90deg, rgba(0, 0, 0, 0.5), #fff)"></rect></g>',
    );
  });

  it("draws computed clipping shapes", () => {
    expect(
      render(
        `return <Visualizer.Svg><rect clipPath={\`circle(\${tokens.length * 10}px)\`} /></Visualizer.Svg>;`,
      ),
    ).toContain('<rect clip-path="circle(10px)"></rect>');
  });

  it("leaves a null attribute unset", () => {
    expect(
      render(
        `return <Visualizer.Svg><rect fill={tokens.length > 5 ? "red" : null} width={1} /></Visualizer.Svg>;`,
      ),
    ).toContain('<rect width="1"></rect>');
  });
});
