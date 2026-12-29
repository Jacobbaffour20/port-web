const $ = (id) => document.getElementById(id);

function notice(text, isError) {
    $("notice").textContent = text;
    $("notice").classList.toggle("error", Boolean(isError));
}

async function call(method, path, data) {
    const options = { method };
    if (method !== "GET") {
        options.headers = { "Content-Type": "application/json" };
        options.body = JSON.stringify(data || {});
    }
    const response = await fetch("/api/admin/" + path, options);
    const result = await response.json();
    if (response.status === 401) showLogin();
    if (!response.ok) throw new Error(result.error);
    return result;
}

function showLogin() {
    $("login").hidden = false;
    $("dashboard").hidden = true;
}

// Runs an action, then refreshes the lists and reports how it went.
async function run(action, done) {
    try {
        await action();
        await refresh();
        notice(done);
    } catch (error) {
        notice(error.message, true);
    }
}

function button(label, onClick) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "small-btn";
    element.textContent = label;
    element.addEventListener("click", onClick);
    return element;
}

function entryCard(entry) {
    const card = document.createElement("article");
    card.className = "admin-card";
    const title = document.createElement("h3");
    const body = document.createElement("p");
    const actions = document.createElement("div");
    title.textContent = entry.title;
    body.textContent = entry.body;

    const publish = entry.published ? "Unpublish" : entry.kind === "post" ? "Publish" : "Approve";
    actions.append(button(publish, () =>
        run(() => call("PATCH", "entries/" + entry.id, { published: !entry.published }), entry.published ? "Taken off the site." : "Now on the site.")));
    if (entry.kind === "post") actions.append(button("Edit", () => edit(entry, card)));
    actions.append(button("Delete", () => {
        if (confirm(`Delete "${entry.title}" for good?`)) run(() => call("DELETE", "entries/" + entry.id), "Deleted.");
    }));
    card.append(title, body, actions);
    return card;
}

function edit(entry, card) {
    const form = $("new-post").cloneNode(true);
    form.removeAttribute("id");
    form.elements.title.value = entry.title;
    form.elements.body.value = entry.body;
    form.querySelector("button").textContent = "Save changes";
    form.append(button("Cancel", () => card.replaceWith(entryCard(entry))));
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        run(() => call("PATCH", "entries/" + entry.id, Object.fromEntries(new FormData(form))), "Saved.");
    });
    card.replaceChildren(form);
}

async function refresh() {
    const { entries } = await call("GET", "entries");
    const show = (id, kind, published) => {
        const cards = entries.filter((e) => e.kind === kind && Boolean(e.published) === published).map(entryCard);
        $(id).replaceChildren(...(cards.length ? cards : ["Nothing here."]));
    };
    show("pending-messages", "message", false);
    show("draft-posts", "post", false);
    show("live-posts", "post", true);
    show("live-messages", "message", true);
    $("login").hidden = true;
    $("dashboard").hidden = false;
}

$("login").addEventListener("submit", (event) => {
    event.preventDefault();
    const password = $("password").value;
    $("login").reset();
    run(() => call("POST", "login", { password }), "Logged in.");
});
$("logout").addEventListener("click", async () => {
    try {
        await call("POST", "logout");
        showLogin();
        notice("Logged out.");
    } catch (error) {
        notice(error.message, true);
    }
});
$("new-post").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target;
    run(async () => {
        await call("POST", "posts", Object.fromEntries(new FormData(form)));
        form.reset();
    }, "Draft saved. Publish it when you are ready.");
});

refresh().catch(() => showLogin());
