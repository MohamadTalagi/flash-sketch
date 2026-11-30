// ============================================================
//  Lobby: online players, open rooms, create/join, ready up
// ============================================================
const Lobby = (function () {
    let socket = null;
    let room = null;
    const MAX_SECONDS = 64;

    const tierFor = flash => flash >= 4 ? { name: "Relaxed", mult: 0.5 } : flash >= 2 ? { name: "Normal", mult: 1 }
        : flash >= 1 ? { name: "Hard", mult: 1.5 } : { name: "Nightmare", mult: 2 };
    const fmtFlash = f => (f % 1 ? f.toFixed(1) : f) + " s";
    const esc = s => $("<div>").text(s).html();

    // Fill a pair of <select>s for cards / flash time, greying out combos over the cap
    const buildSelects = function ($cards, $flash, cards, flash) {
        $cards.empty();
        for (let c = 4; c <= 32; c += 2) {
            $cards.append(`<option value="${c}" ${c * 0.5 > MAX_SECONDS ? "disabled" : ""}>${c} cards</option>`);
        }
        $cards.val(cards);
        refreshFlash($flash, cards, flash);
    };
    const refreshFlash = function ($flash, cards, flash) {
        $flash.empty();
        let best = 0.5;
        for (let f = 0.5; f <= 8; f += 0.5) {
            const ok = cards * f <= MAX_SECONDS;
            if (ok) best = f;
            const hint = ok ? "" : ` (max ${Math.floor(MAX_SECONDS / cards * 2) / 2} s for ${cards} cards)`;
            $flash.append(`<option value="${f}" ${ok ? "" : "disabled"}>${fmtFlash(f)} - ${tierFor(f).name}${hint}</option>`);
        }
        $flash.val(cards * flash <= MAX_SECONDS ? flash : best);
    };
    const tierHTML = (cards, flash) => {
        const t = tierFor(flash);
        return `<span class="tier-${t.name}">${t.name} &times;${t.mult}</span> &middot; ${cards} cards &middot; ${fmtFlash(flash)} per word &middot; ${Math.round(cards * flash)} s of flashing`;
    };

    const init = function (s) {
        socket = s;

        // create-room form
        buildSelects($("#set-cards"), $("#set-flash"), 16, 2);
        const updateCreateTier = () => $("#create-tier").html(tierHTML(+$("#set-cards").val(), +$("#set-flash").val()));
        $("#set-cards").on("change", function () {
            refreshFlash($("#set-flash"), +this.value, +$("#set-flash").val());
            updateCreateTier();
        });
        $("#set-flash").on("change", updateCreateTier);
        updateCreateTier();

        $("#create-btn").on("click", () => socket.emit("createRoom", { cards: +$("#set-cards").val(), flash: +$("#set-flash").val() }));
        $("#ready-btn").on("click", () => socket.emit("ready"));
        $("#leave-btn").on("click", () => socket.emit("leaveRoom"));
        $("#room-list").on("click", ".join-btn", function () { socket.emit("joinRoom", $(this).data("id")); });

        // host editing room settings
        $("#room-settings").on("change", "select", function () {
            const cards = +$("#room-cards").val();
            refreshFlash($("#room-flash"), cards, +$("#room-flash").val());
            socket.emit("updateSettings", { cards, flash: +$("#room-flash").val() });
        });

        socket.on("lobby", renderLobby);
        socket.on("room", renderRoom);
    };

    const renderLobby = function (data) {
        const me = Auth.getUser() && Auth.getUser().username;
        const $online = $("#online-list").empty();
        data.online.forEach(n => $online.append(`<li>${esc(n)}${n === me ? " <small>(you)</small>" : ""}</li>`));

        const $rooms = $("#room-list").empty();
        if (!data.rooms.length) $rooms.append('<li class="empty">No rooms yet - create one!</li>');
        data.rooms.forEach(r => {
            const canJoin = r.status === "open" && r.host !== me && !room;
            const status = r.status === "playing" ? "Playing" : r.status === "full" ? "Full" : "Open";
            $rooms.append(`<li><div class="room-info"><b class="c-o">${esc(r.host)}</b>${r.guest ? ` vs <b class="c-p">${esc(r.guest)}</b>` : ""}
                <small><span class="tier-${r.tier}">${r.tier}</span> &middot; ${r.cards} cards &middot; ${fmtFlash(r.flash)} &middot; ${status}</small></div>
                ${canJoin ? `<button class="btn btn-small btn-purple join-btn" data-id="${r.id}">Join</button>` : ""}</li>`);
        });
    };

    const renderRoom = function (r) {
        room = r;
        const me = Auth.getUser() && Auth.getUser().username;
        if (!r) {
            $("#room-panel").hide();
            $("#create-panel").show();
            socket.emit("getLobby");
            return;
        }
        $("#create-panel").hide();
        $("#room-panel").show();
        $("#room-id").text("#" + r.id);
        $("#room-host").text(r.host);
        $("#room-guest").text(r.guest || "Waiting for an opponent...");
        $("#ready-host").text(r.ready[r.host] ? "READY" : "");
        $("#ready-guest").text(r.guest && r.ready[r.guest] ? "READY" : "");

        const isHost = r.host === me;
        if (isHost) {
            $("#room-settings").html(`<div class="settings-form"><label>Cards<select id="room-cards"></select></label>
                <label>Flash time<select id="room-flash"></select></label></div><div class="tier-line">${tierHTML(r.settings.cards, r.settings.flash)}</div>`);
            buildSelects($("#room-cards"), $("#room-flash"), r.settings.cards, r.settings.flash);
        } else {
            $("#room-settings").html(`<div class="tier-line">${tierHTML(r.settings.cards, r.settings.flash)}</div>
                <p class="hint">The host chooses the settings.</p>`);
        }
        const myReady = !!r.ready[me];
        $("#ready-btn").prop("disabled", !r.guest)
            .toggleClass("is-ready", myReady)
            .text(!r.guest ? "Waiting for opponent" : myReady ? "Ready! (click to cancel)" : "Ready");
    };

    const refreshTop = function () {
        fetch("/leaderboard").then(r => r.json()).then(json => {
            const $top = $("#top-list").empty();
            if (!json.leaderboard || !json.leaderboard.length) return $top.append('<li class="empty">No games yet</li>');
            json.leaderboard.slice(0, 5).forEach(r => $top.append(`<li>${esc(r.username)} &ndash; <b>${r.bestScore}</b> <small>(${r.accuracy}%)</small></li>`));
        }).catch(() => {});
    };

    const clearRoom = () => renderRoom(null);

    return { init, refreshTop, clearRoom, tierFor, fmtFlash, esc };
})();
