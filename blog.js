(function () {
    var section = document.getElementById("blog");
    var form = document.getElementById("wall-form");
    var status = document.getElementById("wall-msg");

    function card(entry, className, byline) {
        var article = document.createElement("article");
        article.className = className;
        var heading = document.createElement("h3");
        var body = document.createElement("p");
        var date = document.createElement("time");
        heading.textContent = entry.title;
        body.textContent = entry.body;
        date.dateTime = entry.date;
        date.textContent = new Date(entry.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
        article.append.apply(article, byline ? [body, heading, date] : [heading, date, body]);
        return article;
    }

    function fill(id, emptyId, entries, className, byline) {
        var list = document.getElementById(id);
        list.replaceChildren.apply(list, entries.map(function (entry) { return card(entry, className, byline); }));
        document.getElementById(emptyId).hidden = entries.length > 0;
    }

    // The section stays hidden where there is no server, such as GitHub Pages.
    fetch("/api/wall")
        .then(function (response) {
            if (!response.ok) throw new Error("HTTP " + response.status);
            return response.json();
        })
        .then(function (wall) {
            fill("posts", "posts-empty", wall.posts, "post", false);
            fill("messages", "messages-empty", wall.messages, "note", true);
            section.hidden = false;
            document.getElementById("blog-link").hidden = false;
            if (location.hash === "#blog") section.scrollIntoView();
        })
        .catch(function (error) { console.error("Blog unavailable:", error.message); });

    form.addEventListener("submit", function (event) {
        event.preventDefault();
        var button = form.querySelector("button");
        button.disabled = true;
        status.textContent = "";
        fetch("/api/messages", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(Object.fromEntries(new FormData(form)))
        })
            .then(function (response) {
                return response.json().then(function (data) {
                    if (!response.ok) throw new Error(data.error);
                });
            })
            .then(function () {
                form.reset();
                status.className = "";
                status.textContent = "Thank you! Your message will appear once Jacob approves it.";
            })
            .catch(function (error) {
                status.className = "error";
                status.textContent = error.message || "Sorry, your message could not be sent.";
            })
            .finally(function () { button.disabled = false; });
    });
})();
