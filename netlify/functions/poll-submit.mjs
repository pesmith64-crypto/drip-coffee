import { randomUUID } from "node:crypto";
import { escapeHtml, html, json, wantsPage } from "../lib/http.mjs";
import { saveResponse, TEST_MARKER } from "../lib/store.mjs";
import { validateSubmission } from "../lib/validate.mjs";

function page(title, inner) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${escapeHtml(title)} · Drip coffee</title>
  <link rel="stylesheet" href="/poll.css">
</head>
<body>
  <main class="wrap fallback-page">${inner}</main>
</body>
</html>`;
}

function fail(request, error, status) {
  if (wantsPage(request)) {
    return html(
      page(
        "try again",
        `<h1 class="hero-title">try again</h1><p class="lede">${escapeHtml(error)}</p><p><a class="back-link" href="/poll">back to the poll</a></p>`
      ),
      status
    );
  }
  return json({ error }, status);
}

function ok(request) {
  if (wantsPage(request)) {
    return html(
      page(
        "thanks",
        `<h1 class="hero-title">thanks!</h1><p class="lede">we read every one.</p><p><a class="back-link" href="/">back to Drip</a></p>`
      )
    );
  }
  return json({ ok: true });
}

function payloadFromForm(form) {
  return {
    choices: form.getAll("choices").map(String),
    somethingElse: String(form.get("somethingElse") || ""),
    location: String(form.get("location") || ""),
    oneThing: String(form.get("oneThing") || ""),
    drip_hp: String(form.get("drip_hp") || ""),
  };
}

export async function handleSubmit(request) {
  if (request.method !== "POST") return fail(request, "method not allowed", 405);

  const advertised = Number(request.headers.get("content-length") || 0);
  if (advertised > 20_000) return fail(request, "that note is a little long.", 413);

  const type = request.headers.get("content-type") || "";
  let payload;
  try {
    if (type.includes("application/json")) {
      const raw = await request.text();
      if (raw.length > 8000) return fail(request, "that note is a little long.", 413);
      payload = JSON.parse(raw);
    } else if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      payload = payloadFromForm(await request.formData());
    } else {
      return fail(request, "check your answers and try again.", 415);
    }
  } catch {
    return fail(request, "check your answers and try again.", 400);
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail(request, "check your answers and try again.", 400);
  }

  const trap = payload.drip_hp;
  const trapped = typeof trap === "string" ? trap.trim() !== "" : trap != null && trap !== "";
  if (trapped) return ok(request);

  const result = validateSubmission(payload);
  if (!result.ok) return fail(request, result.error, 400);

  const record = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    ...result.value,
  };

  const markedTest = typeof record.oneThing === "string" && record.oneThing.includes(TEST_MARKER);

  try {
    await saveResponse(record, request);
  } catch (err) {
    console.error("poll save failed");
    console.error(err && err.message ? err.message : err);
    if (markedTest && !wantsPage(request)) {
      const detail = String(err && err.message ? err.message : err).slice(0, 400);
      return json({ error: "save failed", detail }, 500);
    }
    return fail(request, "something went wrong. try again in a moment.", 500);
  }

  if (markedTest && !wantsPage(request)) return json({ ok: true, id: record.id });
  return ok(request);
}

export default handleSubmit;

export const config = {
  path: "/api/poll",
};
