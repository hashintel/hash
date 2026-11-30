/**
 * The token playground: a panel over the real app that adjusts the design
 * system's color, type and shape tokens live, and shares the result as a link
 * or as JSON. Colors use a purpose-built editor; type and shape use DialKit.
 * Prototype only.
 */

import "dialkit/styles.css";
import "./token-playground.css";
import { DialRoot, useDialKitController } from "dialkit";
import { useEffect, useMemo, useRef, useState } from "react";

import { startSimulationWithTimeline } from "./auto-run";
import {
  isTokenPlaygroundEnabled,
  takeAutoRun,
  takeSharedRecipe,
  tuneHashPrefix,
  tuneSearchParam,
} from "./boot";
import { ColorPanel } from "./color-panel";
import figmaPalettes from "./figma-palettes.json";
import {
  codePalette,
  createDefaultRecipe,
  decodeRecipeDiff,
  diffRecipe,
  encodeRecipeDiff,
  mergeRecipe,
  type ColorSpace,
  type HueName,
  type HueTune,
  type Recipe,
} from "./recipe";
import { Specimens } from "./specimens";
import {
  cssColorsToHex,
  declarationsToCss,
  findTokenRoot,
  groupByHue,
  readBaseTokens,
  withBaseAlpha,
  recipeDeclarations,
  type BaseTokens,
  type ScaleColors,
} from "./token-css";

/** The Figma design system's `color.core` modes, read on 30 Nov 2026. */
const palettesByName: Record<string, Record<string, string>> = figmaPalettes;
// Figma's plain grey mode goes last: its solid steps match the code's own.
const lastPalette = "Gray";
const paletteNames = [
  codePalette,
  ...Object.keys(palettesByName).filter((name) => name !== lastPalette),
  ...(lastPalette in palettesByName ? [lastPalette] : []),
];

type Slider = [value: number, min: number, max: number, step: number];

const createDialConfig = (defaults: Recipe) => ({
  type: {
    size: [1, 0.8, 1.3, 0.01] satisfies Slider as Slider,
    leading: [1, 0.8, 1.4, 0.01] satisfies Slider as Slider,
    tracking: [0, -0.03, 0.05, 0.001] satisfies Slider as Slider,
    weightNormal: [
      defaults.type.weightNormal,
      300,
      900,
      5,
    ] satisfies Slider as Slider,
    weightMedium: [
      defaults.type.weightMedium,
      300,
      900,
      5,
    ] satisfies Slider as Slider,
    weightSemibold: [
      defaults.type.weightSemibold,
      300,
      900,
      5,
    ] satisfies Slider as Slider,
    _collapsed: true,
  },
  shape: {
    density: [1, 0.7, 1.4, 0.01] satisfies Slider as Slider,
    roundness: [1, 0, 2.5, 0.05] satisfies Slider as Slider,
    _collapsed: true,
  },
  copyLink: { type: "action" as const, label: "Copy link to this recipe" },
  copyJson: { type: "action" as const, label: "Copy as JSON" },
  reset: { type: "action" as const, label: "Reset everything" },
});

const copyText = (text: string): void => {
  void navigator.clipboard.writeText(text);
};

type ActionContext = {
  recipe: Recipe;
  scales: ScaleColors;
  scalesAreBase: boolean;
  reset: () => void;
};

const TokenPanel = ({ base, root }: { base: BaseTokens; root: Element }) => {
  const defaults = useMemo(
    () => createDefaultRecipe(base.fontWeights),
    [base.fontWeights],
  );
  const dialConfig = useMemo(() => createDialConfig(defaults), [defaults]);

  const [collapsed, setCollapsed] = useState(() => !isTokenPlaygroundEnabled());
  const [showSpecimens, setShowSpecimens] = useState(false);
  const [palette, setPalette] = useState(codePalette);
  const [space, setSpace] = useState<ColorSpace>(defaults.space);
  const [tunes, setTunes] = useState<Record<HueName, HueTune>>(defaults.colors);

  const actionContext = useRef<ActionContext | null>(null);

  const runAction = (action: string): void => {
    const context = actionContext.current;
    if (!context) {
      return;
    }
    const diff = diffRecipe(context.recipe, defaults);

    if (action === "copyLink") {
      const url = new URL(window.location.href);
      url.searchParams.set(tuneSearchParam, "1");
      url.hash = `${tuneHashPrefix.slice(1)}${encodeRecipeDiff(diff)}`;
      copyText(url.toString());
    } else if (action === "copyJson") {
      const declarations = recipeDeclarations(
        context.recipe,
        base,
        defaults,
        context.scales,
        context.scalesAreBase,
      );
      const colorNames = declarations
        .map(([name]) => name)
        .filter((name) => name.startsWith("--colors-"));
      const colorHexes = cssColorsToHex(
        root,
        colorNames.map((name) => `var(${name})`),
      );
      copyText(
        JSON.stringify(
          {
            recipe: diff,
            colors: Object.fromEntries(
              colorNames.map((name, index) => [name, colorHexes[index]]),
            ),
            other: Object.fromEntries(
              declarations.filter(([name]) => !name.startsWith("--colors-")),
            ),
          },
          null,
          2,
        ),
      );
    } else if (action === "reset") {
      context.reset();
    }
  };

  const dial = useDialKitController("Type and shape", dialConfig, {
    id: "token-playground",
  });

  const { type, shape } = dial.values;
  const { setValues, resetValues } = dial;

  const paletteColors = palettesByName[palette];
  const scalesAreBase = paletteColors === undefined;
  const scales = useMemo(
    () =>
      paletteColors
        ? withBaseAlpha(groupByHue(paletteColors), base.colors)
        : base.colors,
    [paletteColors, base.colors],
  );

  const recipe = useMemo<Recipe>(
    () => ({ palette, space, colors: tunes, type, shape }),
    [palette, space, tunes, type, shape],
  );

  useEffect(() => {
    actionContext.current = {
      recipe,
      scales,
      scalesAreBase,
      reset: () => {
        resetValues();
        setPalette(codePalette);
        setSpace(defaults.space);
        setTunes(defaults.colors);
      },
    };
  }, [recipe, scales, scalesAreBase, resetValues, defaults]);

  useEffect(() => {
    const encoded = takeSharedRecipe();
    if (encoded === null) {
      return;
    }
    const shared = mergeRecipe(defaults, decodeRecipeDiff(encoded));
    setPalette(shared.palette);
    setSpace(shared.space);
    setTunes(shared.colors);
    setValues({ type: shared.type, shape: shared.shape });
  }, [defaults, setValues]);

  /**
   * Undo and redo over the whole recipe. A change is recorded once the
   * controls have been still for a moment, so one drag is one step. The
   * shortcuts apply only while the panel was the last thing clicked, which
   * leaves the app's own undo alone.
   */
  const panelRef = useRef<HTMLElement | null>(null);
  const history = useRef<{ steps: Recipe[]; index: number }>({
    steps: [],
    index: -1,
  });
  const restoring = useRef(false);

  useEffect(() => {
    const { steps, index } = history.current;
    if (restoring.current) {
      restoring.current = false;
      return;
    }
    if (index === -1) {
      history.current = { steps: [recipe], index: 0 };
      return;
    }
    const timer = window.setTimeout(() => {
      history.current = {
        steps: [...steps.slice(0, index + 1), recipe],
        index: index + 1,
      };
    }, 350);
    return () => window.clearTimeout(timer);
  }, [recipe]);

  useEffect(() => {
    let panelIsActive = false;
    const onPointerDown = (event: PointerEvent) => {
      panelIsActive =
        event.target instanceof Node &&
        (panelRef.current?.contains(event.target) ?? false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !panelIsActive ||
        event.key.toLowerCase() !== "z" ||
        !(event.metaKey || event.ctrlKey)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const { steps, index } = history.current;
      const target = steps[event.shiftKey ? index + 1 : index - 1];
      if (!target) {
        return;
      }
      history.current = {
        steps,
        index: event.shiftKey ? index + 1 : index - 1,
      };
      restoring.current = true;
      setPalette(target.palette);
      setSpace(target.space);
      setTunes(target.colors);
      setValues({ type: target.type, shape: target.shape });
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [setValues]);

  /** Cmd or Ctrl with period shows and hides the panel from anywhere. */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "." && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setCollapsed((current) => !current);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const styleRef = useRef<HTMLStyleElement | null>(null);
  useEffect(() => {
    const style = document.createElement("style");
    style.dataset.tokenPlayground = "";
    document.head.append(style);
    styleRef.current = style;
    return () => {
      style.remove();
      styleRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (styleRef.current) {
      styleRef.current.textContent = declarationsToCss(
        recipeDeclarations(recipe, base, defaults, scales, scalesAreBase),
      );
    }
  }, [recipe, base, defaults, scales, scalesAreBase]);

  return (
    <>
      {showSpecimens && !collapsed ? <Specimens /> : null}
      <button
        className="tp-fab"
        type="button"
        hidden={!collapsed}
        aria-label="Show the token playground"
        title="Tokens (⌘.)"
        onClick={() => setCollapsed(false)}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
          <circle
            cx="7"
            cy="7.5"
            r="4.5"
            fill="var(--colors-blue-s90, #3b82f6)"
          />
          <circle
            cx="13"
            cy="7.5"
            r="4.5"
            fill="var(--colors-red-s90, #ef4444)"
            opacity="0.85"
          />
          <circle
            cx="10"
            cy="12.5"
            r="4.5"
            fill="var(--colors-yellow-s90, #f5d90a)"
            opacity="0.85"
          />
        </svg>
      </button>
      <aside ref={panelRef} className="tp-panel" hidden={collapsed}>
        <header className="tp-header">
          <span>Tokens</span>
          <button
            className="tp-link"
            type="button"
            hidden={collapsed}
            aria-pressed={showSpecimens}
            onClick={() => setShowSpecimens(!showSpecimens)}
          >
            {showSpecimens ? "Hide components" : "Show components"}
          </button>
          <button
            className="tp-link"
            type="button"
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? "Show" : "Hide"} <kbd className="tp-kbd">⌘.</kbd>
          </button>
        </header>
        <div hidden={collapsed}>
          <ColorPanel
            root={root}
            palettes={paletteNames}
            palette={palette}
            onPaletteChange={setPalette}
            space={space}
            onSpaceChange={setSpace}
            scales={scales}
            tunes={tunes}
            onTuneChange={(hueName, tune) =>
              setTunes((current) => ({ ...current, [hueName]: tune }))
            }
            onReset={() => {
              setPalette(defaults.palette);
              setSpace(defaults.space);
              setTunes(defaults.colors);
            }}
            canReset={
              palette !== defaults.palette ||
              space !== defaults.space ||
              tunes !== defaults.colors
            }
          />
          {/* Type and shape controls are kept mounted but hidden for now. */}
          <div hidden>
            <DialRoot productionEnabled mode="inline" versions="menu" />
          </div>
          <div className="tp-actions">
            <button
              className="tp-button"
              type="button"
              onClick={() => runAction("copyLink")}
            >
              Copy link to this recipe
            </button>
            <button
              className="tp-button"
              type="button"
              onClick={() => runAction("copyJson")}
            >
              Copy as JSON
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};

/**
 * Waits for the app to render its token root, reads the design system's own
 * values from it, then shows the panel.
 */
export const TokenPlayground = () => {
  const [found, setFound] = useState<{
    base: BaseTokens;
    root: Element;
  } | null>(null);

  useEffect(() => {
    const look = (): boolean => {
      const root = findTokenRoot();
      if (!root) {
        return false;
      }
      setFound({ base: readBaseTokens(root), root });
      return true;
    };

    if (look()) {
      return;
    }
    const observer = new MutationObserver(() => {
      if (look()) {
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  const root = found?.root;
  useEffect(() => {
    if (!root || !takeAutoRun()) {
      return;
    }
    return startSimulationWithTimeline(root);
  }, [root]);

  return found ? <TokenPanel base={found.base} root={found.root} /> : null;
};
