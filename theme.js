// Dark is STYLE.CSS on its own; glass.css and light.css are laid over it.
// Loaded in <head> so the saved theme is in place before the page appears.
(function () {
    var DEFAULT = "glass";
    var THEMES = ["dark", "glass", "light"];

    function apply(theme) {
        document.documentElement.dataset.theme = theme;
        document.querySelectorAll("link[data-theme-css]").forEach(function (link) {
            link.media = link.dataset.themeCss === theme ? "all" : "not all";
        });
        document.querySelectorAll(".theme-toggle button").forEach(function (button) {
            button.setAttribute("aria-pressed", button.dataset.setTheme === theme);
        });
    }

    var saved = null;
    try {
        saved = localStorage.getItem("theme");
    } catch (error) { /* Storage can be blocked; the default is used. */ }
    var current = THEMES.includes(saved) ? saved : DEFAULT;
    apply(current);

    document.addEventListener("DOMContentLoaded", function () {
        apply(current);
        document.querySelector(".theme-toggle").addEventListener("click", function (event) {
            var button = event.target.closest("button");
            if (!button) return;
            current = button.dataset.setTheme;
            apply(current);
            try {
                localStorage.setItem("theme", current);
            } catch (error) { /* The choice lasts for this visit only. */ }
        });
    });
})();
