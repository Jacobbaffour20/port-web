const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("./server.js");

const PASSWORD = "correct horse battery";

async function start(t, { password = PASSWORD, dir } = {}) {
  const dataDir = dir || fs.mkdtempSync(path.join(os.tmpdir(), "blog-"));
  const server = createApp({ dataDir, password });
  await new Promise((resolve) => server.listen(0, resolve));
  let stopped;
  const stop = () => (stopped ??= new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  t.after(async () => {
    await stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  let cookie = "";
  const call = async (method, url, data, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method,
      headers: { cookie, ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...headers },
      body: method === "GET" ? undefined : JSON.stringify(data || {}),
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    return { status: response.status, body: await response.json().catch(() => null), headers: response.headers };
  };
  return { call, stop, dataDir };
}

test("drafts and visitor messages stay private until published", async (t) => {
  const { call } = await start(t);
  assert.deepEqual((await call("GET", "/api/wall")).body, { posts: [], messages: [] });
  assert.equal((await call("POST", "/api/messages", { name: "Ama", message: "<b>Hi</b>" })).status, 201);
  assert.equal((await call("GET", "/api/wall")).body.messages.length, 0);

  assert.equal((await call("POST", "/api/admin/login", { password: PASSWORD })).status, 200);
  const { entries } = (await call("GET", "/api/admin/entries")).body;
  assert.equal(entries.filter((e) => e.kind === "post").length, 3);
  const message = entries.find((e) => e.kind === "message");
  await call("PATCH", `/api/admin/entries/${message.id}`, { published: true, body: "changed" });
  const wall = (await call("GET", "/api/wall")).body;
  assert.equal(wall.messages[0].body, "<b>Hi</b>");
  await call("DELETE", `/api/admin/entries/${message.id}`);
  assert.equal((await call("GET", "/api/wall")).body.messages.length, 0);
});

test("posts can be written, edited and unpublished", async (t) => {
  const { call } = await start(t);
  await call("POST", "/api/admin/login", { password: PASSWORD });
  const { id } = (await call("POST", "/api/admin/posts", { title: "One", body: "Text" })).body;
  await call("PATCH", `/api/admin/entries/${id}`, { title: "Two", published: true });
  assert.equal((await call("GET", "/api/wall")).body.posts[0].title, "Two");
  await call("PATCH", `/api/admin/entries/${id}`, { published: false });
  assert.equal((await call("GET", "/api/wall")).body.posts.length, 0);
});

test("admin routes need a valid login", async (t) => {
  const { call } = await start(t);
  for (const [method, url] of [["GET", "/api/admin/entries"], ["POST", "/api/admin/posts"], ["PATCH", "/api/admin/entries/1"], ["DELETE", "/api/admin/entries/1"]]) {
    assert.equal((await call(method, url)).status, 401);
    assert.equal((await call(method, url, {}, { cookie: "session=9999999999999.AAAA" })).status, 401);
  }
  for (let i = 0; i < 10; i++) assert.equal((await call("POST", "/api/admin/login", { password: "wrong" })).status, 401);
  assert.equal((await call("POST", "/api/admin/login", { password: PASSWORD })).status, 429);
});

test("admin stays off without a strong password", async (t) => {
  const { call } = await start(t, { password: "" });
  assert.equal((await call("POST", "/api/admin/login", { password: "" })).status, 503);
});

test("bad messages, bots and floods are turned away", async (t) => {
  const { call } = await start(t);
  assert.equal((await call("POST", "/api/messages", { name: " ", message: "x" })).status, 400);
  assert.equal((await call("POST", "/api/messages", { name: "A", message: "x".repeat(501) })).status, 400);
  assert.equal((await call("POST", "/api/messages", { name: "A", message: "x".repeat(40000) })).status, 413);
  assert.equal((await call("POST", "/api/messages", { name: "A", message: "x" }, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await call("POST", "/api/messages", { name: "Bot", message: "x", website: "spam" })).status, 201);
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/api/messages", { name: "A", message: "x" })).status, 201);
  assert.equal((await call("POST", "/api/messages", { name: "A", message: "x" })).status, 429);
  await call("POST", "/api/admin/login", { password: PASSWORD });
  const { entries } = (await call("GET", "/api/admin/entries")).body;
  assert.equal(entries.filter((e) => e.kind === "message").length, 5);
});

test("only public files are served", async (t) => {
  const { call } = await start(t);
  for (const url of ["/", "/STYLE.CSS", "/admin", "/blog.js", "/waves-tall.svg", "/glass.css", "/glass.js", "/light.css", "/theme.js", "/JACOB_GYAMFI_CV.pdf", "/avatar.png", "/GYAMFI%20JACOB%20KYEI%20BAFFOUR%20-%20BS24104720.pdf", "/vendor/fontawesome/css/all.min.css"]) {
    assert.equal((await call("GET", url)).status, 200, url);
  }
  for (const url of ["/server.js", "/drafts.js", "/package.json", "/data/blog.db", "/.git/config", "/vendor/..%2fserver.js", "/api/nope"]) {
    assert.equal((await call("GET", url)).status, 404, url);
  }
});

test("entries survive a restart and deleted drafts do not return", async (t) => {
  const first = await start(t);
  await first.call("POST", "/api/admin/login", { password: PASSWORD });
  for (const id of [1, 2, 3]) await first.call("DELETE", `/api/admin/entries/${id}`);
  await first.call("POST", "/api/admin/posts", { title: "Kept", body: "Text" });
  await first.stop();
  const second = await start(t, { dir: first.dataDir });
  await second.call("POST", "/api/admin/login", { password: PASSWORD });
  const { entries } = (await second.call("GET", "/api/admin/entries")).body;
  assert.deepEqual(entries.map((e) => e.title), ["Kept"]);
});
