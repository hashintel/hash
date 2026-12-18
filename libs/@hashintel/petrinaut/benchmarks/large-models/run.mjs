// Opens the large-model harness once per model in a fresh Chrome, so every
// load is cold. Each run writes its report and a picture of what was drawn,
// and prints one line.
//
//   node benchmarks/large-models/run.mjs models=a.glb,b.glb limits=prototype,lifted
//   node benchmarks/large-models/run.mjs scenes=line.json limits=lifted
//
// `models` and `scenes` name files under `/models/` of the server at
// `origin`. Every other `key=value` goes to the page: see `main.ts`.
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { loadavg } from "node:os";
import { resolve } from "node:path";

import { chromium } from "playwright";

const {
  origin = "http://127.0.0.1:6031",
  models = "",
  scenes = "",
  limits = "prototype,lifted",
  output: outputArgument,
  ...pageArguments
} = Object.fromEntries(
  process.argv.slice(2).map((argument) => argument.split("=")),
);
const output = resolve(
  outputArgument ?? new URL("./results", import.meta.url).pathname,
);
await mkdir(output, { recursive: true });

const list = (value) => value.split(",").filter((item) => item !== "");
const subjects = [
  ...list(models).map((file) => ({ key: "model", file })),
  ...list(scenes).map((file) => ({ key: "scene", file })),
];
if (subjects.length === 0) {
  console.error(
    "Name what to measure: models=a.glb,b.glb or scenes=line.json.",
  );
  process.exitCode = 1;
}
const megabytes = (bytes) => Math.round(bytes / 1e6);

/** What macOS charges to Chrome's GPU process, which unlike its resident size counts what it holds on the graphics card. */
const gpuProcessBytes = async (browser) => {
  try {
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    const { id } = processInfo.find(({ type }) => type === "GPU");
    const text = execFileSync("footprint", [String(id)], { encoding: "utf8" });
    const [, amount, unit] = /Footprint: ([\d.]+) (KB|MB|GB)/u.exec(text);
    const units = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
    return Math.round(Number(amount) * units[unit]);
  } catch {
    return null;
  }
};

for (const subject of subjects) {
  for (const limit of list(limits)) {
    const label = `${subject.file.replace(/\.(glb|json)$/u, "")}.${limit}${
      pageArguments.copies ? `.x${pageArguments.copies}` : ""
    }${pageArguments.width ? `.${pageArguments.width}w` : ""}`;
    const query = new URLSearchParams({
      ...pageArguments,
      [subject.key]: `/models/${subject.file}`,
      limits: limit,
    });
    // Installed Chrome draws on the graphics card. Playwright's own build
    // draws in software when headless, which measures nothing useful here.
    const browser = await chromium.launch({
      channel: "chrome",
      args: ["--ignore-gpu-blocklist"],
    });
    let row;
    try {
      const page = await browser.newPage({
        viewport: { width: 1920, height: 1200 },
      });
      const crashed = new Promise((_resolve, reject) => {
        page.on("crash", () => reject(new Error("The page crashed.")));
      });
      // three logs a texture it could not load and draws the mesh without
      // it. The page is told nothing: the console is the only witness.
      let texturesNotLoaded = 0;
      page.on("console", (message) => {
        if (message.text().includes("Couldn't load texture")) {
          texturesNotLoaded++;
        }
      });
      await page.goto(
        `${origin}/benchmarks/large-models/large-models.html?${query}`,
      );
      const report = await Promise.race([
        page
          .waitForFunction(() => globalThis.__largeModelsReport, undefined, {
            timeout: 20 * 60_000,
            polling: 250,
          })
          .then((handle) => handle.jsonValue()),
        crashed,
      ]);
      const gpuBytes = await gpuProcessBytes(browser);
      if (report.frame) {
        await page
          .locator("#picture")
          .screenshot({ path: `${output}/${label}.png` });
      }
      row = {
        label,
        loadAverage: loadavg()[0],
        gpuBytes,
        texturesNotLoaded,
        ...report,
      };
    } catch (error) {
      row = { label, error: String(error) };
    } finally {
      await browser.close();
    }
    await writeFile(`${output}/${label}.json`, JSON.stringify(row, null, 2));

    const loaded = row.models ?? [];
    const failures = loaded
      .filter((model) => model.failure)
      .map((model) => `${model.name}: ${model.failure}`);
    const bytes = loaded.reduce(
      (total, model) => total + (model.bytes ?? 0),
      0,
    );
    console.log(
      [
        label,
        row.error ?? (failures.join("; ") || "loaded"),
        bytes > 0
          ? `${megabytes(bytes)} MB in ${loaded.length} ${loaded.length === 1 ? "file" : "files"}`
          : "",
        row.texturesNotLoaded
          ? `${row.texturesNotLoaded} textures not loaded`
          : "",
        row.frame
          ? `${row.frame.triangles} triangles in ${row.frame.drawCalls} draws`
          : "",
        row.loadMs ? `load ${Math.round(row.loadMs)} ms` : "",
        row.firstDrawMs ? `first draw ${Math.round(row.firstDrawMs)} ms` : "",
        row.draw
          ? `draw ${row.draw.callMs.toFixed(1)} ms, ${row.draw.finishedMs.toFixed(1)} ms with the graphics card`
          : "",
        row.gpuBytes ? `GPU process ${megabytes(row.gpuBytes)} MB` : "",
        row.environment?.webglRenderer ?? "",
      ]
        .filter((part) => part !== "")
        .join(" | "),
    );
  }
}
