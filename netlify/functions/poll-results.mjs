import { checkAuth } from "../lib/auth.mjs";
import { json } from "../lib/http.mjs";
import { listResponses } from "../lib/store.mjs";
import { summarize, toCsv } from "../lib/summary.mjs";

export async function handleResults(request) {
  if (request.method !== "GET") return json({ error: "method not allowed" }, 405);

  const url = new URL(request.url);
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
