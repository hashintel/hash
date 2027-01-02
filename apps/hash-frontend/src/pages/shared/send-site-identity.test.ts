import { afterEach, expect, it, vi } from "vitest";

import { sendSiteIdentity } from "./send-site-identity";

const proof = "header..iv.ciphertext.tag";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("only relays compact encrypted proofs from the hosted app", async () => {
  const post = vi.fn();
  vi.stubGlobal("fetch", post);
  vi.stubGlobal("location", { origin: "https://stage.hash.ai" });
  await sendSiteIdentity(proof);
  vi.stubGlobal("location", { origin: "https://app.hash.ai" });
  for (const invalid of [
    undefined,
    {},
    "example@example.invalid",
    "x".repeat(4096) + proof,
  ]) {
    await sendSiteIdentity(invalid);
  }
  expect(post).not.toHaveBeenCalled();
  post.mockRejectedValue(new Error("Website unavailable"));
  await expect(sendSiteIdentity(proof)).resolves.toBeUndefined();
  expect(post).toHaveBeenCalledExactlyOnceWith(
    "https://hash.ai/api/a/identity",
    {
      method: "POST",
      credentials: "include",
      body: proof,
      mode: "cors",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      keepalive: true,
      signal: expect.any(AbortSignal),
    },
  );
});
