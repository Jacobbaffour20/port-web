const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const LIMITS = { name: 60, title: 120, message: 500, post: 5000, pending: 300 };
const MIN_PASSWORD = 12;
const SESSION_MS = 12 * 60 * 60 * 1000;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

// Only these files are ever served, so server code and data stay private.
function loadFiles(root) {
  const files = new Map();
  const add = (rel) => {
    const body = fs.readFileSync(path.join(root, rel));
    files.set("/" + rel.split(path.sep).join("/"), {
      body,
      type: TYPES[path.extname(rel).toLowerCase()],
      etag: '"' + crypto.createHash("sha256").update(body).digest("base64url").slice(0, 22) + '"',
    });
  };
  for (const name of fs.readdirSync(root)) {
    if (/\.(html|css|png|svg|pdf)$/i.test(name)) add(name);
  }
  add("blog.js");
  add("admin.js");
  add("glass.js");
  add("theme.js");
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (TYPES[path.extname(entry.name)]) add(rel);
    }
  };
  walk("vendor");
  files.set("/", files.get("/index.html"));
  files.set("/admin", files.get("/admin.html"));
  return files;
}

function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, "blog.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  if (db.prepare("PRAGMA user_version").get().user_version === 0) {
    db.exec(`BEGIN;
      CREATE TABLE entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK (kind IN ('post', 'message')),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        published INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        published_at TEXT
      );`);
    const insert = db.prepare("INSERT INTO entries (kind, title, body, created_at) VALUES ('post', ?, ?, ?)");
    for (const draft of require("./drafts.js")) insert.run(draft.title, draft.body, new Date().toISOString());
    db.exec("PRAGMA user_version = 1; COMMIT;");
  }
  return db;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Allows `max` hits per key in each window, held in memory only.
function rateLimiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) hits.set(key, (entry = { count: 0, reset: now + windowMs }));
    return ++entry.count <= max;
  };
}

function text(value, label, max) {
  const clean = typeof value === "string"
    ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim()
    : "";
  if (!clean) throw new HttpError(400, `Please enter ${label}.`);
  if (clean.length > max) throw new HttpError(400, `Please keep ${label} under ${max} characters.`);
  return clean;
}

function readJson(req) {
  // Requiring JSON means other websites cannot submit forms here.
  if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) throw new HttpError(415, "Expected JSON.");
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= 32 * 1024) chunks.push(chunk);
    });
    req.on("error", reject);
    req.on("end", () => {
      if (size > 32 * 1024) return reject(new HttpError(413, "That is too long."));
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!data || typeof data !== "object") throw new Error();
        resolve(data);
      } catch {
        reject(new HttpError(400, "Invalid JSON."));
      }
    });
  });
}

function createApp({ dataDir, password = "", secureCookies = false }) {
  const files = loadFiles(__dirname);
  const db = openDatabase(dataDir);
  const sessionKey = crypto.randomBytes(32); // Restarting the server logs the admin out.
  const allowMessage = rateLimiter(5, 60 * 60 * 1000);
  const allowLogin = rateLimiter(10, 15 * 60 * 1000);
  const adminEnabled = password.length >= MIN_PASSWORD;

  const sign = (value) => crypto.createHmac("sha256", sessionKey).update(value).digest();
  const cookie = (value, maxAge) =>
    `session=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? "; Secure" : ""}`;
  const isAdmin = (req) => {
    const match = /(?:^|;\s*)session=(\d+)\.([\w-]+)/.exec(req.headers.cookie || "");
    if (!match || Number(match[1]) < Date.now()) return false;
    const given = Buffer.from(match[2], "base64url");
    const expected = sign(match[1]);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  };
  const clientIp = (req) => req.headers["x-real-ip"] || req.socket.remoteAddress;
  const publicRow = (row) => ({ id: row.id, title: row.title, body: row.body, date: row.published_at });

  async function api(req, res, route) {
    const send = (status, data, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
      res.end(JSON.stringify(data));
    };

    if (route === "GET /api/wall") {
      const list = db.prepare("SELECT * FROM entries WHERE kind = ? AND published = 1 ORDER BY published_at DESC, id DESC LIMIT ?");
      return send(200, { posts: list.all("post", 30).map(publicRow), messages: list.all("message", 60).map(publicRow) });
    }

    if (route === "POST /api/messages") {
      const data = await readJson(req);
      const name = text(data.name, "your name", LIMITS.name).replace(/\n/g, " ");
      const body = text(data.message, "a message", LIMITS.message);
      if (data.website) return send(201, { ok: true }); // Hidden field that only bots fill in.
      if (!allowMessage(clientIp(req))) throw new HttpError(429, "You have sent several messages already. Please try again later.");
      const waiting = db.prepare("SELECT count(*) AS n FROM entries WHERE kind = 'message' AND published = 0").get().n;
      if (waiting >= LIMITS.pending) throw new HttpError(503, "The wall is not taking new messages right now. Please try again later.");
      db.prepare("INSERT INTO entries (kind, title, body, created_at) VALUES ('message', ?, ?, ?)").run(name, body, new Date().toISOString());
      return send(201, { ok: true });
    }

    if (route === "POST /api/admin/login") {
      if (!adminEnabled) throw new HttpError(503, `Admin is off. Set ADMIN_PASSWORD (at least ${MIN_PASSWORD} characters) in Railway first.`);
      const data = await readJson(req);
      if (!allowLogin(clientIp(req))) throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
      const given = typeof data.password === "string" ? data.password : "";
      if (!crypto.timingSafeEqual(sign(given), sign(password))) throw new HttpError(401, "Wrong password.");
      const expires = String(Date.now() + SESSION_MS);
      return send(200, { ok: true }, { "Set-Cookie": cookie(`${expires}.${sign(expires).toString("base64url")}`, SESSION_MS / 1000) });
    }

    if (route.includes(" /api/admin/")) {
      if (!isAdmin(req)) throw new HttpError(401, "Please log in.");
      if (route === "POST /api/admin/logout") {
        await readJson(req);
        return send(200, { ok: true }, { "Set-Cookie": cookie("", 0) });
      }
      if (route === "GET /api/admin/entries") {
        return send(200, { entries: db.prepare("SELECT * FROM entries ORDER BY published, id DESC").all() });
      }
      if (route === "POST /api/admin/posts") {
        const data = await readJson(req);
        const result = db.prepare("INSERT INTO entries (kind, title, body, created_at) VALUES ('post', ?, ?, ?)").run(
          text(data.title, "a title", LIMITS.title), text(data.body, "some text", LIMITS.post), new Date().toISOString());
        return send(201, { id: Number(result.lastInsertRowid) });
      }
      const match = /^(PATCH|DELETE) \/api\/admin\/entries\/(\d{1,12})$/.exec(route);
      if (match) {
        const row = db.prepare("SELECT * FROM entries WHERE id = ?").get(Number(match[2]));
        if (!row) throw new HttpError(404, "That entry no longer exists.");
        const data = await readJson(req);
        if (match[1] === "DELETE") {
          db.prepare("DELETE FROM entries WHERE id = ?").run(row.id);
          return send(200, { ok: true });
        }
        // Visitors' words can be approved or deleted, but not rewritten.
        const editable = row.kind === "post";
        const title = editable && "title" in data ? text(data.title, "a title", LIMITS.title) : row.title;
        const body = editable && "body" in data ? text(data.body, "some text", LIMITS.post) : row.body;
        const published = "published" in data ? (data.published === true ? 1 : 0) : row.published;
        const publishedAt = published ? row.published_at || new Date().toISOString() : row.published_at;
        db.prepare("UPDATE entries SET title = ?, body = ?, published = ?, published_at = ? WHERE id = ?").run(title, body, published, publishedAt, row.id);
        return send(200, { ok: true });
      }
    }
    throw new HttpError(404, "Not found.");
  }

  function serveFile(req, res, pathname) {
    const file = files.get(pathname);
    if (!file || !["GET", "HEAD"].includes(req.method)) {
      res.writeHead(file ? 405 : 404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end(file ? "Method not allowed" : "Page not found");
    }
    const headers = {
      ETag: file.etag,
      "Cache-Control": pathname.startsWith("/vendor/") ? "public, max-age=604800" : "no-cache",
    };
    if (pathname.startsWith("/admin")) headers["Content-Security-Policy"] = "default-src 'self'; frame-ancestors 'none'";
    if (req.headers["if-none-match"] === file.etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, { ...headers, "Content-Type": file.type, "Content-Length": file.body.length });
    res.end(req.method === "HEAD" ? undefined : file.body);
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "DENY");
    try {
      let pathname;
      try {
        pathname = decodeURIComponent(req.url.split("?")[0]);
      } catch {
        throw new HttpError(400, "Bad address.");
      }
      if (pathname.startsWith("/api/")) await api(req, res, `${req.method} ${pathname}`);
      else serveFile(req, res, pathname);
    } catch (error) {
      if (!error.status) console.error(error);
      if (res.headersSent) return res.destroy();
      res.writeHead(error.status || 500, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ error: error.status ? error.message : "Something went wrong. Please try again." }));
    }
  });
  server.on("close", () => db.close());
  return server;
}

module.exports = { createApp };

if (require.main === module) {
  const onRailway = Boolean(process.env.RAILWAY_ENVIRONMENT_ID);
  const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (onRailway && !volume) console.warn("No volume attached: blog posts and messages will be lost on the next deploy.");
  if ((process.env.ADMIN_PASSWORD || "").length < MIN_PASSWORD) {
    console.warn(`Admin page is off: set ADMIN_PASSWORD to at least ${MIN_PASSWORD} characters.`);
  }
  const server = createApp({
    dataDir: volume || process.env.DATA_DIR || path.join(__dirname, "data"),
    password: process.env.ADMIN_PASSWORD,
    secureCookies: onRailway,
  });
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => console.log(`Listening on port ${port}`));
  process.on("SIGTERM", () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
  });
}
