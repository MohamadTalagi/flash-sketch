// ============================================================
//  Customize Character: skin tone (6) and outfit colour (14, or
//  "Team" = orange when hosting / purple when joining). The look
//  is saved on the player's account and shown to both players in
//  the waiting room, during the game and on the game over page.
// ============================================================
const Character = (function () {
    let socket = null;
    let draft = null;          // the look being edited
    let timer = null, frame = 0, cheerUntil = 0;
    const PREVIEW_POSES = ["idle", "idle", "draw1", "draw2", "draw1", "draw2", "draw1", "draw2", "think", "think"];
    const OUTFIT_LABELS = {
        team: "Team", red: "Red", orange: "Orange", yellow: "Yellow", green: "Green", teal: "Teal", cerulean: "Cerulean",
        blue: "Blue", indigo: "Indigo", purple: "Purple", magenta: "Magenta", brown: "Brown", white: "White", grey: "Grey", black: "Black"
    };

    const current = () => (Auth.getUser() && Auth.getUser().look) || { skin: 1, outfit: null };

    // The little painter next to your name in the lobby
    const refresh = function () {
        $("#me-painter").attr("src", Painter.url(current(), "orange", "idle"));
    };

    const drawPreview = function () {
        const pose = performance.now() < cheerUntil ? "cheer" : PREVIEW_POSES[frame % PREVIEW_POSES.length];
        $("#char-img").attr("src", Painter.url(draft, "orange", pose));
    };

    const renderSwatches = function () {
        const $skin = $("#skin-swatches").empty();
        Painter.SKINS.forEach((c, i) => $skin.append(
            `<button class="swatch-btn skin ${draft.skin === i ? "sel" : ""}" data-skin="${i}" style="background:${c}" title="Skin tone ${i + 1}"></button>`));
        const $out = $("#outfit-swatches").empty();
        const key = draft.outfit || "team";
        $out.append(`<button class="swatch-btn team ${key === "team" ? "sel" : ""}" data-outfit="team" title="Team colour"></button>`);
        Object.keys(Painter.OUTFITS).forEach(name => $out.append(
            `<button class="swatch-btn ${key === name ? "sel" : ""}" data-outfit="${name}" style="background:${Painter.OUTFITS[name]}" title="${OUTFIT_LABELS[name]}"></button>`));
        $("#outfit-name").text(`· ${OUTFIT_LABELS[key]}`);
    };

    // Every change makes the painter cheer, so the preview reacts to your clicks
    const change = function (patch) {
        Object.assign(draft, patch);
        cheerUntil = performance.now() + 700;
        renderSwatches();
        drawPreview();
    };

    const open = function () {
        draft = Object.assign({}, current());
        renderSwatches();
        frame = 0;
        drawPreview();
        $("#char-modal").css("display", "flex");
        clearInterval(timer);
        timer = setInterval(() => { frame++; drawPreview(); }, 220);
    };
    const close = function () {
        $("#char-modal").hide();
        clearInterval(timer);
    };

    const save = function () {
        const $b = $("#char-save").prop("disabled", true);
        socket.emit("setLook", draft, res => {
            $b.prop("disabled", false);
            if (!res || res.status !== "success") return Main.toast("Sorry, your character could not be saved.");
            Auth.getUser().look = res.look;
            refresh();
            close();
            Main.toast("Looking good! Your painter has been updated.");
        });
    };

    const init = function (s) {
        socket = s;
        $("#customize-btn, #me-painter-btn").on("click", open);
        $("#char-cancel").on("click", close);
        $("#char-modal").on("click", function (e) { if (e.target === this) close(); });
        $("#char-save").on("click", save);
        $("#skin-swatches").on("click", ".swatch-btn", function () { change({ skin: +$(this).data("skin") }); });
        $("#outfit-swatches").on("click", ".swatch-btn", function () {
            const o = $(this).data("outfit");
            change({ outfit: o === "team" ? null : o });
        });
        $(document).on("keydown", e => { if (e.key === "Escape" && $("#char-modal").is(":visible")) close(); });
        Painter.ready.then(refresh);   // recoloured sprites need the drawings to be loaded
    };

    return { init, refresh };
})();
