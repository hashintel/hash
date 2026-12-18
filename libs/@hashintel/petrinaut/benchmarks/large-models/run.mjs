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

const args = Object.fromEntries(
  process.argv.slice(2).map((argument) => argument.split("=")),
);
const {
  origin = "http://127.0.0.1:6031",
  models = "",
  scenes = "",
  limits = "prototype,lifted",
  // Installed Chrome draws on the graphics card. Playwright's own build
  // draws in software when headless, which measures nothing useful here.
  channel = "chrome",
  headless = "true",
  timeoutMinutes = "20",
  output: outputArgument,
  ...pageArguments
} = args;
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

/** The memory macOS charges to a process, which unlike its resident size counts what it holds on the graphics card. */
const footprintBytes = (pid) => {
  try {
    const text = execFileSync("footprint", [String(pid)], { encoding: "utf8" });
    const match = /Footprint: ([\d.]+) (KB|MB|GB)/u.exec(text);
    const units = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
    return match ? Math.round(Number(match[1]) * units[match[2]]) : null;
  } catch {
    return null;
  }
};

const processMemory = async (browser) => {
  const session = await browser.newBrowserCDPSession();
  const { processInfo } = await session.send("SystemInfo.getProcessInfo");
  const memory = {};
  for (const { type, id } of processInfo) {
    if (type === "renderer" || type === "GPU") {
      // A browser has spare renderers; the page's is the largest.
      memory[type] = Math.max(memory[type] ?? 0, footprintBytes(id) ?? 0);
    }
  }
  return {
    rendererBytes: memory.renderer ?? null,
    gpuBytes: memory.GPU ?? null,
  };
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
    const browser = await chromium.launch({
      channel,
      headless: headless === "true",
      args: ["--enable-precise-memory-info", "--ignore-gpu-blocklist"],
    });
    let row;
    try {
      const page = await browser.newPage({
        viewport: { width: 1920, height: 1200 },
      });
      const crashed = new Promise((_resolve, reject) => {
        page.on("crash", () => reject(new Error("The page crashed.")));
      });
      // A texture the graphics card refuses leaves the model drawn without
      // it and the page none the wiser: the console is the only witness.
      const complaints = [];
      page.on("console", (message) => {
        if (["error", "warning"].includes(message.type())) {
          complaints.push(message.text());
        }
      });
      await page.goto(
        `${origin}/benchmarks/large-models/large-models.html?${query}`,
      );
      const report = await Promise.race([
        page
          .waitForFunction(() => globalThis.__largeModelsReport, undefined, {
            timeout: Number(timeoutMinutes) * 60_000,
            polling: 250,
          })
          .then((handle) => handle.jsonValue()),
        crashed,
      ]);
      const memory = await processMemory(browser);
      if (report.firstDraw) {
        await page
          .locator("#picture")
          .screenshot({ path: `${output}/${label}.png` });
      }
      row = {
        label,
        loadAverage: loadavg()[0],
        ...memory,
        // three reports a texture it could not decode and draws without it.
        texturesNotLoaded: complaints.filter((text) =>
          text.includes("Couldn't load texture"),
        ).length,
        complaints: complaints.slice(0, 5),
        ...report,
      };
    } catch (error) {
      row = { label, error: String(error) };
    } finally {
      await browser.close();
    }
    await writeFile(`${output}/${label}.json`, JSON.stringify(row, null, 2));

    const loaded = row.models ?? [];
    const failures = loaded.filter((model) => model.failure);
    const bytes = loaded.reduce(
      (total, model) => total + (model.bytes ?? 0),
      0,
    );
    console.log(
      [
        label,
        row.error ??
          (failures.length > 0
            ? failures
                .map((model) => `${model.name}: ${model.failure.message}`)
                .join("; ")
            : "loaded"),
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
        row.firstDraw
          ? `first draw ${Math.round(row.firstDraw.finishedMs)} ms`
          : "",
        row.draw
          ? `draw ${row.draw.call.median.toFixed(1)} ms, ${row.draw.finished.median.toFixed(1)} ms with the graphics card`
          : "",
        row.gpuBytes ? `GPU process ${megabytes(row.gpuBytes)} MB` : "",
        row.environment?.webglRenderer ?? "",
      ]
        .filter((part) => part !== "")
        .join(" | "),
    );
  }
}
