import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CHOICES, LOCATIONS } from "../netlify/lib/options.mjs";
import { responsePrefix, usesNetlifyBlobs } from "../netlify/lib/store.mjs";
import { summarize, toCsv } from "../netlify/lib/summary.mjs";
import { validateSubmission } from "../netlify/lib/validate.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function choiceValues(html, name) {
  return [...html.matchAll(/<input\b[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => tag.includes(`name="${name}"`))
    .map((tag) => {
      const value = tag.match(/value="([^"]+)"/);
      if (!value) throw new Error(`missing value on ${name}`);
      return value[1];
    });
}

describe("poll page copy", () => {
  test("question options match the server, with friendlier baristas in place", async () => {
    const html = await readFile(path.join(root, "poll.html"), "utf8");
    assert.deepEqual(choiceValues(html, "choices"), CHOICES);
    assert.deepEqual(choiceValues(html, "location"), LOCATIONS);
    const inside = CHOICES.indexOf("faster service inside");
    assert.equal(CHOICES[inside + 1], "friendlier baristas");
    assert.match(html, /help us make Drip better/);
    assert.match(html, /2 quick taps, about 20 seconds\./);
    assert.match(html, /what would make Drip better for you\?/);
    assert.match(html, /pick up to 2/);
    assert.match(html, /which Drip do you go to most\?/);
    assert.match(html, /if you could change one thing, what would it be\?/);
    assert.match(html, /<h1 class="thanks-title"[^>]*>thanks!<\/h1>/);
    assert.match(html, /we read every one\./);
  });

  test("public pages never say optional or offer a reward code", async () => {
    const files = ["poll.html", "poll.js", "poll.css", "poll-results.html", "poll-results.js", "poll-results.css"];
    for (const file of files) {
      const text = (await readFile(path.join(root, file), "utf8")).toLowerCase();
      assert.equal(text.includes("optional"), false, file);
      assert.equal(text.includes("reward code"), false, file);
      assert.equal(text.includes("promo code"), false, file);
      assert.equal(text.includes("free drink"), false, file);
    }
  });

  test("the link preview points at a branded image", async () => {
    const html = await readFile(path.join(root, "poll.html"), "utf8");
    assert.match(html, /property="og:title" content="help us make Drip better"/);
    assert.match(html, /property="og:description" content="2 quick taps, about 20 seconds\. tell us what would make Drip better\."/);
    assert.match(html, /property="og:image" content="https:\/\/mydripcoffee\.com\/assets\/poll-og\.png"/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
  });
});

describe("validation", () => {
  test("accepts two choices and an empty note", () => {
    const result = validateSubmission({
      choices: ["friendlier baristas", "faster service inside"],
      location: "Brookings",
      oneThing: "",
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.value.choices, ["faster service inside", "friendlier baristas"]);
    assert.equal(result.value.oneThing, "");
    assert.equal(result.value.somethingElse, "");
  });

  test("requires a write-in when something else is picked", () => {
    const missing = validateSubmission({
      choices: ["something else"],
      somethingElse: "   ",
      location: "Lake Norden",
    });
    assert.equal(missing.ok, false);
    const kept = validateSubmission({
      choices: ["something else", "longer or earlier hours"],
      somethingElse: "  a real breakfast sandwich ",
      location: "Watertown",
      oneThing: "open a little earlier",
    });
    assert.equal(kept.ok, true);
    assert.equal(kept.value.somethingElse, "a real breakfast sandwich");
    assert.equal(kept.value.oneThing, "open a little earlier");
  });

  test("rejects a third choice, an unknown shop, and a long note", () => {
    assert.equal(
      validateSubmission({
        choices: ["faster drive-through", "faster service inside", "friendlier baristas"],
        location: "Lake Norden",
      }).ok,
      false
    );
    assert.equal(validateSubmission({ choices: ["Brookings"], location: "Brookings" }).ok, false);
    assert.equal(
      validateSubmission({ choices: ["faster drive-through"], location: "sioux falls" }).ok,
      false
    );
    assert.equal(
      validateSubmission({
        choices: ["faster drive-through"],
        location: "Lake Norden",
        oneThing: "a".repeat(401),
      }).ok,
      false
    );
  });
});

describe("summary", () => {
  test("counts choices, splits them by shop, and keeps write-ins", () => {
    const summary = summarize([
      {
        id: "a",
        createdAt: "2026-11-28T15:00:00.000Z",
        choices: ["friendlier baristas", "faster service inside"],
        somethingElse: "",
        location: "Lake Norden",
        oneThing: "softer chairs",
      },
      {
        id: "b",
        createdAt: "2026-11-28T16:00:00.000Z",
        choices: ["something else"],
        somethingElse: "more oat milk",
        location: "Brookings",
        oneThing: "",
      },
    ]);
    assert.equal(summary.total, 2);
    const baristas = summary.choices.find((row) => row.label === "friendlier baristas");
    assert.equal(baristas.count, 1);
    assert.equal(baristas.byLocation["Lake Norden"], 1);
    assert.equal(baristas.byLocation.Brookings, 0);
    assert.equal(summary.locations.find((row) => row.label === "Watertown").count, 0);
    assert.equal(summary.writeIns[0].somethingElse, "more oat milk");
    assert.equal(summary.writeIns[1].oneThing, "softer chairs");
  });

  test("csv escapes quotes and neutralizes formulas", () => {
    const csv = toCsv([
      {
        id: "a",
        createdAt: "2026-11-28T15:00:00.000Z",
        location: "Watertown",
        choices: ["something else"],
        somethingElse: 'say "hi"',
        oneThing: "=cmd",
      },
    ]);
    assert.match(csv, /"say ""hi"""/);
    assert.match(csv, /'=cmd/);
    assert.match(csv, /choice_1,choice_2/);
  });
});

describe("blob store selection", () => {
  test("production functions use the site store when NETLIFY is unset", () => {
    assert.equal(usesNetlifyBlobs({}), false);
    assert.equal(usesNetlifyBlobs({ NETLIFY: "true" }), true);
    assert.equal(usesNetlifyBlobs({ SITE_ID: "57f72704-b426-4562-b4ca-f9f5dde36307" }), true);
    assert.equal(usesNetlifyBlobs({ URL: "https://mydripcoffee.com" }), true);
    const runtime = { SITE_ID: "57f72704-b426-4562-b4ca-f9f5dde36307" };
    assert.equal(responsePrefix(new Request("https://mydripcoffee.com/api/poll"), runtime), "prod/");
    assert.equal(
      responsePrefix(new Request("https://drip-coffee-site.netlify.app/api/poll"), runtime),
      "prod/"
    );
    assert.equal(
      responsePrefix(new Request("https://deploy-preview-5--drip-coffee-site.netlify.app/api/poll"), runtime),
      "preview/deploy-preview-5/"
    );
    assert.equal(responsePrefix(undefined, { CONTEXT: "production" }), "prod/");
    assert.equal(responsePrefix(undefined, { CONTEXT: "deploy-preview", REVIEW_ID: "12" }), "preview/12/");
    assert.equal(responsePrefix(undefined, { CONTEXT: "local" }), "local/");
    assert.equal(responsePrefix(undefined, {}), "local/");
  });
});

describe("poll api", { concurrency: false }, () => {
  let dir;

  test("saves a response and shows it on the results page", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "drip-poll-"));
    process.env.POLL_DATA_FILE = path.join(dir, "responses.json");
    process.env.POLL_RESULTS_KEY = "test-key";
    process.env.CONTEXT = "local";
    delete process.env.NETLIFY;
    delete process.env.SITE_ID;
    delete process.env.SITE_NAME;
    delete process.env.URL;
    delete process.env.NETLIFY_BLOBS_CONTEXT;
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    delete process.env.LAMBDA_TASK_ROOT;

    const { handleSubmit } = await import("../netlify/functions/poll-submit.mjs");
    const { handleResults } = await import("../netlify/functions/poll-results.mjs");
    const { listResponses, saveResponse } = await import("../netlify/lib/store.mjs");

    const honeypot = await handleSubmit(
      new Request("http://local/api/poll", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          choices: ["faster drive-through"],
          location: "Lake Norden",
          drip_hp: "https://spam.example",
        }),
      })
    );
    assert.equal(honeypot.status, 200);

    const saved = await handleSubmit(
      new Request("http://local/api/poll", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          choices: ["friendlier baristas", "faster service inside"],
          location: "Lake Norden",
          oneThing: "remember names",
          drip_hp: "",
        }),
      })
    );
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { ok: true });

    const denied = await handleResults(
      new Request("http://local/api/poll/results", { headers: { authorization: "Bearer nope" } })
    );
    assert.equal(denied.status, 401);

    const results = await handleResults(
      new Request("http://local/api/poll/results?key=test-key", { headers: { accept: "application/json" } })
    );
    assert.equal(results.status, 200);
    const body = await results.json();
    assert.equal(body.total, 1);
    assert.equal(body.choices.find((row) => row.label === "friendlier baristas").count, 1);
    assert.equal(body.locations.find((row) => row.label === "Lake Norden").count, 1);
    assert.equal(body.writeIns[0].oneThing, "remember names");

    const csv = await handleResults(
      new Request("http://local/api/poll/results?format=csv", {
        headers: { authorization: "Bearer test-key" },
      })
    );
    const text = await csv.text();
    assert.match(text, /friendlier baristas/);
    assert.match(text, /remember names/);
    assert.equal(text.includes("spam.example"), false);

    process.env.CONTEXT = "production";
    await saveResponse({
      id: "prod-only",
      createdAt: "2026-11-28T12:00:00.000Z",
      choices: ["longer or earlier hours"],
      somethingElse: "",
      location: "Watertown",
      oneThing: "",
    });
    process.env.CONTEXT = "deploy-preview";
    process.env.REVIEW_ID = "12";
    const previewRows = await listResponses();
    assert.equal(previewRows.length, 0);
    process.env.CONTEXT = "production";
    const prodRows = await listResponses();
    assert.equal(prodRows.length, 1);
  });

  test("refuses results when the key is not configured", async () => {
    process.env.POLL_DATA_FILE = path.join(dir, "empty.json");
    process.env.CONTEXT = "local";
    delete process.env.NETLIFY;
    delete process.env.SITE_ID;
    delete process.env.URL;
    delete process.env.POLL_RESULTS_KEY;
    const { handleResults } = await import("../netlify/functions/poll-results.mjs");
    const res = await handleResults(new Request("http://local/api/poll/results"));
    assert.equal(res.status, 503);
    await rm(dir, { recursive: true, force: true });
  });
});
