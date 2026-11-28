import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT || 4321);

process.env.CONTEXT = "local";
delete process.env.NETLIFY;
const usingDefaultKey = !process.env.POLL_RESULTS_KEY;
if (usingDefaultKey) process.env.POLL_RESULTS_KEY = "local-dev-only";
if (!process.env.POLL_DATA_FILE) process.env.POLL_DATA_FILE = path.join(root, ".poll-data.json");

const { handleSubmit } = await import("../netlify/functions/poll-submit.mjs");
const { handleResults } = await import("../netlify/functions/poll-results.mjs");

const routes = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/menu", "menu.html"],
  ["/menu/", "menu.html"],
  ["/menu.html", "menu.html"],
  ["/poll", "poll.html"],
  ["/poll/", "poll.html"],
  ["/poll.html", "poll.html"],
  ["/poll/results", "poll-results.html"],
  ["/poll/results/", "poll-results.html"],
  ["/poll-results.html", "poll-results.html"],
]);

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function toRequest(req, body) {
  const host = req.headers.host || "127.0.0.1";
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((item) => headers.append(key, item));
    else if (value != null) headers.set(key, String(value));
  }
  const init = { method: req.method, headers };
  if (req.method !== "GET" && req.method !== "HEAD") init.body = body;
  return new Request(`http://${host}${req.url}`, init);
}

async function send(res, response) {
  const headers = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  const buf = Buffer.from(await response.arrayBuffer());
  res.writeHead(response.status, headers);
  res.end(buf);
}

function safeFile(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const relative = decoded.replace(/^\/+/, "");
  const file = path.resolve(root, relative);
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) return null;
  return file;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname === "/api/poll" && req.method === "POST") {
      const response = await handleSubmit(toRequest(req, await readBody(req)));
      await send(res, response);
      return;
    }
    if (url.pathname === "/api/poll/results" && req.method === "GET") {
      const response = await handleResults(toRequest(req, Buffer.alloc(0)));
      await send(res, response);
      return;
    }

    const mapped = routes.get(url.pathname);
    const file = safeFile(mapped ? `/${mapped}` : url.pathname);
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found");
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { "content-type": types[ext] || "application/octet-stream" });
    createReadStream(file).pipe(res);
  } catch (err) {
    console.error(err);
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end("something went wrong");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`drip poll dev http://127.0.0.1:${port}/poll`);
  console.log(`results http://127.0.0.1:${port}/poll/results`);
  if (usingDefaultKey) console.log("local results key: local-dev-only");
});
