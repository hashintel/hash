/**
 * `archinaut serve`: the built site and the agent API from one `node:http`
 * server. A page is `dist/<slug>.html`, as `archinaut build` prerenders it;
 * nothing outside `dist/` is served.
 */

import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, sep } from "node:path";

import { agentApiPrefix, type AgentHandler } from "./handler";
import { nodeMiddleware } from "./node-adapter";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** The file a path names under the directory, trying `<path>.html` and `<path>/index.html`, or null. */
const fileFor = async (
  directory: string,
  pathname: string,
): Promise<{ contents: Buffer; type: string } | null> => {
  const relative = normalize(decodeURIComponent(pathname)).replace(
    /^[/\\]+/u,
    "",
  );
  if (relative.split(sep).includes("..")) {
    return null;
  }
  const candidates =
    relative === ""
      ? ["index.html"]
      : [relative, `${relative}.html`, join(relative, "index.html")];
  for (const candidate of candidates) {
    const contents = await readFile(join(directory, candidate)).catch(
      () => null,
    );
    if (contents !== null) {
      return {
        contents,
        type: contentTypes[extname(candidate)] ?? "application/octet-stream",
      };
    }
  }
  return null;
};

export const serveBuiltSite = (options: {
  directory: string;
  port: number;
  handler: AgentHandler;
}): Promise<Server> => {
  const api = nodeMiddleware(agentApiPrefix, options.handler);
  const server = createServer((incoming, outgoing) => {
    api(incoming, outgoing, () => {
      const { pathname } = new URL(incoming.url ?? "/", "http://localhost");
      void fileFor(options.directory, pathname).then(async (file) => {
        const found = file ?? (await fileFor(options.directory, "/404"));
        outgoing.writeHead(file === null ? 404 : 200, {
          "content-type": found?.type ?? "text/plain",
        });
        outgoing.end(found?.contents ?? "not found");
      });
    });
  });
  return new Promise((resolve) => {
    server.listen(options.port, () => resolve(server));
  });
};
