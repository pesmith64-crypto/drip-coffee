import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getDeployStore, getStore, listStores } from "@netlify/blobs";

const STORE_NAME = "poll-responses";

// Customers text this exact phrase only in the persistence check. Real notes do not.
export const TEST_MARKER = "AGENT TEST PLEASE DELETE";

let writeChain = Promise.resolve();
let recoveryPromise;
let lastRecovery = { copied: 0 };

// NETLIFY and CONTEXT are build-time variables. Netlify does not inject them into
// serverless functions. Functions do get SITE_ID, SITE_NAME, and URL. Checked on
// the live functions: NETLIFY and CONTEXT were unset, and SITE_ID was set.
// Gating on NETLIFY === "true" made production write each answer to the instance's
// /tmp, which the other function never sees and a new instance or deploy throws away.
export function usesNetlifyBlobs(env = process.env) {
  if (
    env.NETLIFY === "true" ||
    env.SITE_ID ||
    env.SITE_NAME ||
    env.URL ||
    env.NETLIFY_BLOBS_CONTEXT ||
    env.AWS_LAMBDA_FUNCTION_NAME ||
    env.LAMBDA_TASK_ROOT
  ) {
    return true;
  }
  if (env !== process.env) return false;
  return typeof globalThis.netlifyBlobsContext === "string" && globalThis.netlifyBlobsContext.length > 0;
}

export function runtimeDiagnostics() {
  return {
    netlifyEnv: process.env.NETLIFY === "true",
    siteId: Boolean(process.env.SITE_ID),
    siteName: Boolean(process.env.SITE_NAME),
    url: Boolean(process.env.URL),
    context: Boolean(process.env.CONTEXT),
    blobsContext: Boolean(process.env.NETLIFY_BLOBS_CONTEXT),
    lambda: Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT),
    store: usesNetlifyBlobs() ? "site" : "file",
  };
}

export function lastRecoveryResult() {
  return lastRecovery;
}

function safeSegment(value) {
  return String(value || "unknown").replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 80);
}

function requestHost(request) {
  if (!request) return "";
  try {
    return new URL(request.url).host;
  } catch {
    return "";
  }
}

// One site-wide store, shared by submit and results. Contexts get separate key
// prefixes so a deploy preview does not mix into production. Production keys
// stay under prod/ for the life of the site, including later deploys.
export function responsePrefix(request, env = process.env) {
  const ctx = env.CONTEXT || "";
  if (ctx === "production") return "prod/";
  if (ctx === "deploy-preview") return `preview/${safeSegment(env.REVIEW_ID || env.BRANCH)}/`;
  if (ctx === "branch-deploy") return `branch/${safeSegment(env.BRANCH)}/`;
  if (ctx === "dev") return "dev/";
  if (ctx) return "local/";
  if (!usesNetlifyBlobs(env)) return "local/";
  const host = requestHost(request);
  if (host.includes("--")) return `preview/${safeSegment(host.split("--")[0])}/`;
  return "prod/";
}

function filePath() {
  return process.env.POLL_DATA_FILE || path.join(os.tmpdir(), "drip-poll-responses.json");
}

async function readFileStore() {
  try {
    const raw = await readFile(filePath(), "utf8");
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("poll store is unreadable");
    }
    return data;
  } catch (err) {
    if (err && err.code === "ENOENT") return {};
    throw err;
  }
}

async function writeFileStore(data) {
  const file = filePath();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data), "utf8");
  await rename(tmp, file);
}

function enqueue(task) {
  const run = writeChain.then(task, task);
  writeChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

function siteStore() {
  return getStore({ name: STORE_NAME, consistency: "strong" });
}

function isPollRecord(record) {
  return Boolean(record && typeof record === "object" && typeof record.id === "string" && Array.isArray(record.choices));
}

async function readJSON(store, key) {
  try {
    return await store.get(key, { type: "json", consistency: "strong" });
  } catch (err) {
    const message = err && err.message ? err.message : "";
    if (err && (err.name === "BlobsConsistencyError" || message.includes("uncachedEdgeURL"))) {
      return store.get(key, { type: "json" });
    }
    throw err;
  }
}

async function listAll(store) {
  const byKey = new Map();
  const seen = new Set();
  async function walk(prefix) {
    if (seen.has(prefix)) return;
    seen.add(prefix);
    const listed = await store.list(prefix ? { prefix, directories: true } : { directories: true });
    for (const blob of (listed && listed.blobs) || []) {
      if (blob && blob.key) byKey.set(blob.key, blob);
    }
    for (const dir of (listed && listed.directories) || []) {
      if (typeof dir !== "string" || !dir) continue;
      await walk(dir.endsWith("/") ? dir : `${dir}/`);
    }
  }
  await walk("");
  if (byKey.size === 0) {
    const flat = await store.list();
    for (const blob of (flat && flat.blobs) || []) {
      if (blob && blob.key) byKey.set(blob.key, blob);
    }
  }
  return [...byKey.values()];
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error("timeout")), ms);
    }),
  ]);
}

function keepSource(key) {
  return !(key.startsWith("preview/") || key.startsWith("branch/") || key.startsWith("dev/"));
}

async function copyMissing(store, existing, record) {
  if (!isPollRecord(record)) return false;
  const key = `prod/${record.id}`;
  if (existing.has(key)) return false;
  const result = await store.setJSON(key, record, { onlyIfNew: true });
  existing.add(key);
  return !result || result.modified !== false;
}

async function recentDeployIds() {
  const siteId = process.env.SITE_ID;
  if (!siteId) return [];
  const res = await fetch(`https://api.netlify.com/api/v1/sites/${siteId}/deploys?per_page=12`);
  if (!res.ok) return [];
  const deploys = await res.json();
  if (!Array.isArray(deploys)) return [];
  return deploys
    .map((deploy) => (deploy && typeof deploy.id === "string" ? deploy.id : ""))
    .filter((id) => /^\w{1,24}$/.test(id))
    .slice(0, 8);
}

async function drainStore(source, site, existing) {
  const blobs = await listAll(source);
  let copied = 0;
  for (const blob of blobs) {
    if (!blob.key || !keepSource(blob.key)) continue;
    const record = await readJSON(source, blob.key);
    if (await copyMissing(site, existing, record)) copied += 1;
  }
  return copied;
}

// Answers written before this fix never reached the site store. Anything still
// sitting in another poll store, or in a deploy-scoped store from an earlier
// deploy, is copied into prod/ and left in place.
async function recoverStray() {
  const site = siteStore();
  const existing = new Set((await listAll(site)).map((blob) => blob.key));
  let copied = 0;

  try {
    const listed = await listStores();
    for (const name of (listed && listed.stores) || []) {
      if (!name || name === STORE_NAME || !/poll/i.test(name)) continue;
      try {
        copied += await withTimeout(drainStore(getStore({ name, consistency: "strong" }), site, existing), 4000);
      } catch (err) {
        console.error("poll store skip", name);
        console.error(err && err.message ? err.message : err);
      }
    }
  } catch (err) {
    console.error("poll store list failed");
    console.error(err && err.message ? err.message : err);
  }

  let deployIds = [];
  try {
    deployIds = await recentDeployIds();
  } catch (err) {
    console.error("poll deploy list failed");
    console.error(err && err.message ? err.message : err);
  }
  for (const deployID of deployIds) {
    try {
      copied += await withTimeout(
        drainStore(getDeployStore({ name: STORE_NAME, deployID }), site, existing),
        4000
      );
    } catch (err) {
      console.error("poll deploy store skip", deployID);
      console.error(err && err.message ? err.message : err);
    }
  }

  return { copied };
}

function recoverOnce() {
  if (!usesNetlifyBlobs()) return Promise.resolve(lastRecovery);
  if (!recoveryPromise) {
    recoveryPromise = recoverStray()
      .then((result) => {
        lastRecovery = result;
        return result;
      })
      .catch((err) => {
        console.error("poll recovery failed");
        console.error(err && err.message ? err.message : err);
        lastRecovery = { copied: 0 };
        return lastRecovery;
      });
  }
  return recoveryPromise;
}

export async function saveResponse(record, request) {
  const key = `${responsePrefix(request)}${record.id}`;
  if (usesNetlifyBlobs()) {
    const store = siteStore();
    const result = await store.setJSON(key, record, { onlyIfNew: true });
    if (result && result.modified === false) throw new Error("could not store response");
    const stored = await readJSON(store, key);
    if (!stored || stored.id !== record.id) throw new Error("could not store response");
    return;
  }
  await enqueue(async () => {
    const data = await readFileStore();
    if (Object.prototype.hasOwnProperty.call(data, key)) throw new Error("could not store response");
    data[key] = record;
    await writeFileStore(data);
  });
}

export async function deleteResponse(record, request) {
  const key = `${responsePrefix(request)}${record.id}`;
  if (usesNetlifyBlobs()) {
    await siteStore().delete(key);
    return;
  }
  await enqueue(async () => {
    const data = await readFileStore();
    delete data[key];
    await writeFileStore(data);
  });
}

export async function recoverNow() {
  return recoverOnce();
}

export async function listResponses(request) {
  const prefix = responsePrefix(request);
  if (usesNetlifyBlobs()) {
    const store = siteStore();
    const blobs = (await listAll(store)).filter((blob) => blob.key && blob.key.startsWith(prefix));
    const records = [];
    let cursor = 0;
    async function worker() {
      while (cursor < blobs.length) {
        const blob = blobs[cursor];
        cursor += 1;
        const record = await readJSON(store, blob.key);
        if (isPollRecord(record)) records.push(record);
      }
    }
    const workers = Math.min(8, blobs.length);
    await Promise.all(Array.from({ length: workers }, () => worker()));
    return records;
  }
  const data = await readFileStore();
  return Object.entries(data)
    .filter(([key]) => key.startsWith(prefix))
    .map(([, record]) => record);
}
