import { get } from "@vercel/edge-config";
import { type NextRequest, NextResponse } from "next/server";

import { buildCspHeader, buildReportingEndpointsHeader } from "./lib/csp";
import {
  returnTypeAsJson,
  versionedUrlRegExp,
} from "./middleware/return-types-as-json";
import { maintenanceRoute } from "./pages/shared/maintenance";

/**
 * Generate a cryptographically random nonce for CSP.
 */
const generateNonce = (): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
};

/**
 * Apply CSP headers and the `x-nonce` request header to a response.
 */
const applyCspHeaders = (
  response: NextResponse,
  cspHeaders: [name: string, value: string | null][],
): NextResponse => {
  for (const [name, value] of cspHeaders) {
    if (value !== null) {
      response.headers.set(name, value);
    }
  }
  return response;
};

export const middleware = async (request: NextRequest) => {
  const nonce = generateNonce();
  const { pathname } = request.nextUrl;
  const cspHeaders: [name: string, value: string | null][] = [
    ["Content-Security-Policy", buildCspHeader({ nonce, pathname })],
    ["Reporting-Endpoints", buildReportingEndpointsHeader()],
  ];

  // Forward the nonce to server-side rendering via a request header so that
  // _document.page.tsx can read it and apply it to <Head> / <NextScript>.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);

  /**
   * 1. Check if the maintenance page should be shown
   */
  if (process.env.EDGE_CONFIG) {
    /**
     * To test this functionality, set the EDGE_CONFIG environment variable to the connection string for an Edge Config store,
     * and set the isInMaintenanceMode key to true in the store.
     *
     * You can get the connection string from the Vercel Dashboard, having set up an appropriate store.
     */
    try {
      const isInMaintenanceMode = await get("isInMaintenanceMode");

      if (isInMaintenanceMode) {
        const response = NextResponse.rewrite(
          new URL(maintenanceRoute, request.url),
          { request: { headers: requestHeaders } },
        );
        return applyCspHeaders(response, cspHeaders);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(
        `Error fetching isInMaintenanceMode from edge config: ${error}`,
      );
    }
  } else if (process.env.VERCEL) {
    // eslint-disable-next-line no-console
    console.warn("EDGE_CONFIG env var is not set");
  }

  /**
   * 2. Check if the request is for an ontology type in JSON format
   */
  const accept = request.headers.get("accept");

  const { url } = request;

  const ontologyType = url.match(versionedUrlRegExp)?.[1];

  if (ontologyType && !accept?.includes("text/html")) {
    return returnTypeAsJson(request);
  }

  /**
   * 3. Default: proceed with CSP headers on all page responses
   */
  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  return applyCspHeaders(response, cspHeaders);
};

export const config = {
  /**
   * Stop middleware running on API routes, static files, and Next.js internals
   * @see https://github.com/vercel/next.js/discussions/36308
   */
  matcher: "/((?!api|static|.*\\..*|_next).*)",
};
