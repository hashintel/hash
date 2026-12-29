import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import svgr from "vite-plugin-svgr";

// Inline copies share a document. Give each mounted icon its own fragment
// references, including when another copy lives in a hidden menu.
export const svgPlugins = () => {
  const scoped: string[] = [];
  const replacements: Record<string, string> = {};
  const directory = fileURLToPath(
    new URL("../src/components/Icon/svgs/", import.meta.url),
  );
  for (const file of globSync("**/*.svg", { cwd: directory })) {
    const svg = readFileSync(`${directory}${file}`, "utf8");
    const ids = Array.from(
      svg.matchAll(/ id="([^"]+)"/g),
      (match) => match[1]!,
    );
    if (ids.length) {
      scoped.push(`**/Icon/svgs/${file}`);
      for (const [index, id] of ids.entries()) {
        replacements[id] = `{instanceId + "-${index}"}`;
        replacements[`url(#${id})`] = `{"url(#" + instanceId + "-${index})"}`;
      }
    }
  }

  return [
    svgr({ include: "**/*.svg", exclude: scoped }),
    svgr({
      include: scoped,
      svgrOptions: {
        replaceAttrValues: replacements,
        template: (
          { imports, componentName, props, jsx, exports },
          { tpl },
        ) => tpl`
          ${imports}
          const ${componentName} = (${props}) => {
            const instanceId = React.useId();
            return ${jsx};
          };
          ${exports}
        `,
      },
    }),
  ];
};
