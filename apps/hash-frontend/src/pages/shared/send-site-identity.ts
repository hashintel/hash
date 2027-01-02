/** The website checks the encrypted proof against its own HttpOnly visitor cookie. */
export const sendSiteIdentity = async (proof: unknown): Promise<void> => {
  if (
    typeof proof !== "string" ||
    proof.length > 4096 ||
    !/^[\w-]+\.\.[\w-]+\.[\w-]+\.[\w-]+$/u.test(proof) ||
    globalThis.location.origin !== "https://app.hash.ai"
  ) {
    return;
  }
  try {
    await fetch("https://hash.ai/api/a/identity", {
      method: "POST",
      body: proof,
      credentials: "include",
      mode: "cors",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      keepalive: true,
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Sign-in and verification continue independently of the website.
  }
};
