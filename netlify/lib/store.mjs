import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getStore } from "@netlify/blobs";

const STORE_NAME = "poll-responses";

let writeChain = Promise.resolve();

function onNetlify() {
  return process.env.NETLIFY === "true";
}

function safeSegment(value) {
  return String(value || "unknown").replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 80);
}

// Site-wide blobs are shared by every deploy, so each context keeps its own prefix.
// Production responses stay under prod/ and are not mixed with preview tests.
export function responsePrefix() {
  const ctx = process.env.CONTEXT || (onNetlify() ? "production" : "local");
  if (ctx === "production") return "prod/";
  if (ctx === "deploy-preview") {
    return `preview/${safeSegment(process.env.REVIEW_ID || process.env.BRANCH)}/`;
  }
  if (ctx === "branch-deploy") return `branch/${safeSegment(process.env.BRANCH)}/`;
  if (ctx === "dev") return "dev/";
  return "local/";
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

export async function saveResponse(record) {
  const key = `${responsePrefix()}${record.id}`;
  if (onNetlify()) {
    const store = getStore(STORE_NAME);
    const result = await store.setJSON(key, record, { onlyIfNew: true });
    if (result && result.modified === false) throw new Error("could not store response");
    return;
  }
  await enqueue(async () => {
    const data = await readFileStore();
    if (Object.prototype.hasOwnProperty.call(data, key)) throw new Error("could not store response");
    data[key] = record;
    await writeFileStore(data);
  });
}

export async function listResponses() {
  const prefix = responsePrefix();
  if (onNetlify()) {
    const store = getStore(STORE_NAME);
    const listed = await store.list({ prefix });
    const blobs = (listed && listed.blobs) || [];
    const records = [];
    let cursor = 0;
    async function worker() {
      while (cursor < blobs.length) {
        const blob = blobs[cursor];
        cursor += 1;
        const record = await store.get(blob.key, { type: "json", consistency: "strong" });
        if (record && typeof record === "object") records.push(record);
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
