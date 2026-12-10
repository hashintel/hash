/**
 * The server takes only JSON in a `POST`: a page of another origin can send a
 * plain-text or form `POST` without a CORS preflight, but not a JSON one. The
 * Node listener asks this before it reads a body, and the server's app asks it
 * again in front of its routes, for a request that reaches the app another
 * way.
 */

/** Whether a `Content-Type` names JSON (`application/json`, with any parameters). */
const isJsonMediaType = (contentType: string | null) =>
  contentType?.split(";", 1)[0]?.trim().toLowerCase() === "application/json";

/** A 415 for a `POST` whose `Content-Type` is not JSON; `undefined` for any other request. Reads no body. */
export const refuseNonJsonPost = (request: Request): Response | undefined =>
  request.method === "POST" &&
  !isJsonMediaType(request.headers.get("content-type"))
    ? new Response("A POST must have Content-Type application/json.", {
        status: 415,
        headers: { "content-type": "text/plain; charset=UTF-8" },
      })
    : undefined;
