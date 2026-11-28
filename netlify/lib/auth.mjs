import { createHash, timingSafeEqual } from "node:crypto";

function digest(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

export function keysMatch(provided, expected) {
  return timingSafeEqual(digest(provided), digest(expected));
}

export function checkAuth(request) {
  const expected = (process.env.POLL_RESULTS_KEY || "").trim();
  if (!expected) return { ok: false, reason: "unconfigured" };

  const header = request.headers.get("authorization") || "";
  const fromHeader = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
  let fromQuery = "";
  try {
    fromQuery = (new URL(request.url).searchParams.get("key") || "").trim();
  } catch {
    fromQuery = "";
  }
  const provided = fromHeader || fromQuery;
  if (!provided || provided.length > 200) return { ok: false, reason: "denied" };
  if (!keysMatch(provided, expected)) return { ok: false, reason: "denied" };
  return { ok: true };
}
