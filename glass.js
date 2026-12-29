(function () {
    // Only for mice and trackpads: phones get the lighter, blur-only glass.
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;

    // A highlight that follows the pointer across each glass surface.
    var surfaces = "nav, .btn, .btnn2, .services-list div, .post, .note, .about-col-2, .contact-left, .contact-right, #wall-form, .work-cover";
    document.addEventListener("pointermove", function (event) {
        var surface = event.target.closest(surfaces);
        if (!surface) return;
        var box = surface.getBoundingClientRect();
        surface.style.setProperty("--mx", event.clientX - box.left + "px");
        surface.style.setProperty("--my", event.clientY - box.top + "px");
    }, { passive: true });

    // Only Chromium browsers can bend what is behind an element.
    var chromium = navigator.userAgentData && navigator.userAgentData.brands.some(function (brand) {
        return brand.brand === "Chromium";
    });
    if (!chromium || matchMedia("(prefers-reduced-transparency: reduce)").matches) return;
    document.body.insertAdjacentHTML("beforeend",
        '<svg width="0" height="0" style="position:absolute" aria-hidden="true">' +
        '<filter id="liquid" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">' +
        '<feTurbulence type="fractalNoise" baseFrequency="0.008 0.012" numOctaves="1" seed="4" result="noise"/>' +
        '<feGaussianBlur in="noise" stdDeviation="2" result="map"/>' +
        '<feDisplacementMap in="SourceGraphic" in2="map" scale="60" xChannelSelector="R" yChannelSelector="G"/>' +
        '</filter></svg>');
    document.documentElement.classList.add("liquid");
})();
