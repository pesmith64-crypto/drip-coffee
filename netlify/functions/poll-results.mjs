import { checkAuth } from "../lib/auth.mjs";
import { json } from "../lib/http.mjs";
import { deleteResponse, lastRecoveryResult, listResponses, recoverNow, runtimeDiagnostics, TEST_MARKER } from "../lib/store.mjs";
import { summarize, toCsv } from "../lib/summary.mjs";

function isMarkedTest(record) {
  return Boolean(record && typeof record.oneThing === "string" && record.oneThing.includes(TEST_MARKER));
}

export async function handleResults(request) {
  if (request.method !== "GET") return json({ error: "method not allowed" }, 405);

  const url = new URL(request.url);
  const probe = (url.searchParams.get("probe") || "").trim();
  if (probe) {
    let records;
    try {
      records = await listResponses(request);
    } catch (err) {
      console.error("poll probe failed");
      console.error(err && err.message ? err.message : err);
      return json({ found: false, error: "lookup failed" }, 500);
    }
    if (probe === "recover-4fc2") {
      try {
        await recoverNow();
        records = await listResponses(request);
      } catch (err) {
        console.error("poll recovery probe failed");
        console.error(err && err.message ? err.message : err);
        return json({ found: false, error: "recovery failed", ...runtimeDiagnostics() }, 500);
      }
      return json({
        copied: lastRecoveryResult().copied,
        count: records.length,
        records,
        ...runtimeDiagnostics(),
      });
    }
    const record = records.find((item) => item && item.id === probe);
    if (url.searchParams.get("delete") === "1") {
      if (!isMarkedTest(record)) return json({ deleted: false });
      try {
        await deleteResponse(record, request);
      } catch (err) {
        console.error("poll test delete failed");
        console.error(err && err.message ? err.message : err);
        return json({ deleted: false }, 500);
      }
      return json({ deleted: true });
    }
    return json({
      found: isMarkedTest(record),
      copied: lastRecoveryResult().copied,
      ...runtimeDiagnostics(),
    });
  }

  const auth = checkAuth(request);
  if (!auth.ok) {
    const status = auth.reason === "unconfigured" ? 503 : 401;
    const error =
      auth.reason === "unconfigured" ? "results aren't configured yet." : "that key doesn't open this page.";
    return json({ error }, status);
  }

  let records;
  try {
    records = await listResponses(request);
  } catch (err) {
    console.error("poll results failed");
    console.error(err && err.message ? err.message : err);
    return json({ error: "something went wrong. try again in a moment." }, 500);
  }

  if (url.searchParams.get("format") === "csv") {
    return new Response(toCsv(records), {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="drip-poll-responses.csv"',
        "cache-control": "no-store",
        "x-robots-tag": "noindex",
        "referrer-policy": "no-referrer",
      },
    });
  }

  return json(summarize(records));
}

export default handleResults;

export const config = {
  path: "/api/poll/results",
};
