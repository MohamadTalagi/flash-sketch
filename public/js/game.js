// ============================================================
//  Game play page
//  - every card is a 600x450 offscreen canvas ("model")
//  - your strokes are drawn on your model and streamed to the
//    opponent; their strokes arrive and are drawn on their model
//  - thumbnails, the big card and the preview copy from the models
// ============================================================
const Game = (function () {
    const W = 600, H = 450;
    const PALETTE = ["#1b1030", "#e53935", "#1e88e5", "#43a047", "#fdd835", "#8d5524"];
    const SIZES = [4, 10, 22];
    const HEX = { orange: "#ff8a00", purple: "#8b3dff" };

    let socket = null;
    let G = null;            // state of the current game
    // mode: "brush", or a shape tool ("rect", "tri", "ellipse") that you drag out like in Paint
    const tool = { color: PALETTE[0], size: 10, eraser: false, mode: "brush" };

    // ---------- card models ----------
    const makeModel = function () {
        const c = document.createElement("canvas");
        c.width = W; c.height = H;
        const x = c.getContext("2d");
        x.fillStyle = "#fff";
        x.fillRect(0, 0, W, H);
        return c;
    };
    const model = (side, card) => {
        if (!G.models[side][card]) G.models[side][card] = makeModel();
        return G.models[side][card];
    };
    const drawPts = function (ctx, color, width, pts) {
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = width;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        if (pts.length === 1) {
            ctx.beginPath();
            ctx.arc(pts[0][0] * W, pts[0][1] * H, width / 2, 0, Math.PI * 2);
            ctx.fill();
            return;
        }
        ctx.beginPath();
        ctx.moveTo(pts[0][0] * W, pts[0][1] * H);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * W, pts[i][1] * H);
        ctx.stroke();
    };
    const clearModel = function (m) {
        const x = m.getContext("2d");
        x.fillStyle = "#fff";
        x.fillRect(0, 0, W, H);
    };
    const markDirty = (side, card) => G.dirty.add(side + ":" + card);

    // ---------- card elements ----------
    const cardEl = function (side, card, num, res) {
        const $c = $(`<div class="card" data-side="${side}" data-card="${card}">
            <div class="card-inner"><canvas class="front" width="${res[0]}" height="${res[1]}"></canvas><div class="back"></div></div>
            <div class="num">${num}</div><div class="xray"></div><div class="lock"></div>
            <div class="hint-tag"></div><div class="note-tag"></div></div>`);
        const canvas = $c.find("canvas")[0];
        (G.displays[side][card] = G.displays[side][card] || []).push(canvas);
        canvas.getContext("2d").drawImage(model(side, card), 0, 0, res[0], res[1]);
        const word = G.xray[side][card];
        if (word) $c.find(".xray").text(word).addClass("has");
        if (side === "opp" && G.hints[card]) $c.find(".hint-tag").text(spaced(G.hints[card])).addClass("has");
        if (side === "me" ? G.notes[card] : G.oppNotes[card]) $c.find(".note-tag").addClass("has");
        const guessed = side === "me" ? G.guessedMine[card] : G.guessedOpp[card];
        if (guessed) $c.addClass("flipped").find(".back").text(guessed);
        return $c;
    };
    const cardsOf = (side, card) => $(`.card[data-side=${side}][data-card=${card}]`);
    // The copy of a card that is on screen right now
    const visibleCard = function (side, card) {
        const guessing = $("#guess-view").is(":visible");
        const list = side === "opp" ? (guessing ? "#opp-guess-grid" : "#opp-live") : (guessing ? "#mine-guessed" : "#deck");
        return $(`${list} .card[data-card=${card}]`)[0];
    };
    // A Red Bird clue such as "e_ep_an_" shown as "e _ e p _ a n _"
    const spaced = p => p.split("").map(ch => (ch === " " ? "  " : ch)).join(" ");
    const batchCards = () => { const a = []; for (let i = 0; i < G.h; i++) a.push(G.firstCard + i); return a; };

    const buildBatch = function () {
        G.displays = { me: {}, opp: {} };
        const $deck = $("#deck").empty(), $live = $("#opp-live").empty();
        const $mine = $("#mine-guessed").empty(), $grid = $("#opp-guess-grid").empty();
        batchCards().forEach((card, i) => {
            $deck.append(cardEl("me", card, i + 1, [160, 120]));
            $live.append(cardEl("opp", card, i + 1, [200, 150]));
            $mine.append(cardEl("me", card, i + 1, [160, 120]));
            $grid.append(cardEl("opp", card, i + 1, [300, 225]));
        });
        // Fewer cards -> bigger thumbnails
        const cols = G.h <= 4 ? 2 : G.h <= 9 ? 3 : 4;
        $("#opp-live").css("grid-template-columns", `repeat(${cols}, 1fr)`);
        $("#opp-guess-grid").css("grid-template-columns", `repeat(${cols}, 1fr)`);
        $("#guess-feed").empty();
        $("#my-guess-history").empty();
    };

    // ---------- helpers ----------
    const fmtTime = ms => {
        const s = Math.ceil(Math.max(0, ms) / 1000);
        return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    };
    const toast = function (msg) {
        $("#toast").text(msg).addClass("show");
        clearTimeout(toast.t);
        toast.t = setTimeout(() => $("#toast").removeClass("show"), 2600);
    };
    const drawingAllowed = () => G && !G.over && (G.phase === "flash" || G.phase === "draw");
    const fitStage = function () {
        const k = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
        const left = (window.innerWidth - 1280 * k) / 2, top = (window.innerHeight - 720 * k) / 2;
        $("#stage").css("transform", `translate(${left}px, ${top}px) scale(${k})`);
    };
    const showOverlay = function (text, sub) {
        $("#overlay").show();
        $("#overlay-text").text(text).css("animation", "none");
        void document.getElementById("overlay-text").offsetWidth;
        $("#overlay-text").css("animation", "");
        $("#overlay-sub").text(sub || "");
    };
    const hideOverlay = () => $("#overlay").hide();

    const setWordHint = function (html) {
        $("#word-text").addClass("hint-text").html(html);
        $("#word-counter").text("");
        $("#word-cat").text("");
    };

    // ---------- active card / drawing ----------
    const setActive = function (card, silent) {
        if (!G || card < G.firstCard || card >= G.firstCard + G.h) return;
        const dir = card > G.active ? "slide-l" : "slide-r";
        endStroke();
        G.active = card;
        $("#deck .card").removeClass("active");
        $(`#deck .card[data-card=${card}]`).addClass("active");
        $("#big-num").text(`Card ${card - G.firstCard + 1} / ${G.h}`);
        const xw = G.xray.me[card];
        $("#big-xray").text(xw || "").toggleClass("has", !!xw);
        $("#big-note").text(G.notes[card] || "").toggleClass("has", !!G.notes[card]).removeClass("slap");
        G.bigDirty = true;
        if (!silent) {
            const $b = $("#big-canvas").removeClass("slide-l slide-r");
            void $b[0].offsetWidth;
            $b.addClass(dir);
            Sound.play("flip");
        }
        socket.emit("active", { card });
    };

    const pointerPos = function (e) {
        const r = e.target.getBoundingClientRect();
        const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
        return [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000];
    };
    const strokeColor = () => tool.eraser ? "#ffffff" : tool.color;
    const strokeWidth = () => tool.eraser ? Math.max(tool.size * 1.8, 16) : tool.size;

    const startStroke = function (p) {
        G.stroke = { card: G.active, c: strokeColor(), w: strokeWidth(), last: null, pending: [p] };
        drawPts(model("me", G.active).getContext("2d"), G.stroke.c, G.stroke.w, [p]);
        G.prev = p;
        G.lastDrawAt = performance.now();
        markDirty("me", G.active);
        G.bigDirty = true;
    };
    const addPoint = function (p) {
        const s = G.stroke;
        drawPts(model("me", s.card).getContext("2d"), s.c, s.w, [G.prev, p]);
        G.prev = p;
        G.lastDrawAt = performance.now();
        s.pending.push(p);
        markDirty("me", s.card);
        G.bigDirty = true;
    };
    const flushStroke = function () {
        const s = G && G.stroke;
        if (!s || !s.pending.length) return;
        const pts = s.last ? [s.last].concat(s.pending) : s.pending;
        socket.emit("stroke", { card: s.card, c: s.c, w: s.w, pts });
        s.last = s.pending[s.pending.length - 1];
        s.pending = [];
    };
    const endStroke = function () {
        if (!G) return;
        if (G.shape) finishShape();
        if (!G.stroke) return;
        flushStroke();
        G.stroke = null;
    };

    // ---------- shape tools (square, triangle, circle) ----------
    // Press where the shape starts and drag: the shape fills the box between the two points, with a live
    // preview, and is drawn when you let go. Shift makes a perfect square / circle. A finished shape is
    // turned into points and sent like any other stroke, so the opponent, the guess phase and the
    // card reveal all show it.
    const shapePoints = function (s) {
        let x0 = s.from[0] * W, y0 = s.from[1] * H, x1 = s.to[0] * W, y1 = s.to[1] * H;
        if (s.even) {
            const d = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
            x1 = x0 + (x1 < x0 ? -d : d);
            y1 = y0 + (y1 < y0 ? -d : d);
        }
        if (Math.abs(x1 - x0) < 4 && Math.abs(y1 - y0) < 4) return null;     // just a click
        const left = Math.min(x0, x1), right = Math.max(x0, x1), top = Math.min(y0, y1), bottom = Math.max(y0, y1);
        let px;
        if (s.mode === "rect") {
            px = [[left, top], [right, top], [right, bottom], [left, bottom], [left, top]];
        } else if (s.mode === "tri") {
            // the tip is on the side you started from: drag down for ▲, drag up for ▼
            const mid = (left + right) / 2;
            px = [[mid, y0], [right, y1], [left, y1], [mid, y0]];
        } else {
            const cx = (left + right) / 2, cy = (top + bottom) / 2, rx = (right - left) / 2, ry = (bottom - top) / 2;
            px = [];
            for (let i = 0; i <= 72; i++) {
                const a = (i / 72) * Math.PI * 2;
                px.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
            }
        }
        return px.map(([x, y]) => [Math.round((x / W) * 10000) / 10000, Math.round((y / H) * 10000) / 10000]);
    };
    const startShape = function (p, even) {
        G.shape = { card: G.active, mode: tool.mode, from: p, to: p, even, c: tool.color, w: tool.size };
        G.lastDrawAt = performance.now();
    };
    const finishShape = function () {
        const s = G.shape;
        G.shape = null;
        G.bigDirty = true;
        const pts = drawingAllowed() ? shapePoints(s) : null;   // time ran out mid-drag: drop it
        if (!pts) return;
        drawPts(model("me", s.card).getContext("2d"), s.c, s.w, pts);
        markDirty("me", s.card);
        socket.emit("stroke", { card: s.card, c: s.c, w: s.w, pts });
        Sound.play("flip");
    };
    const setMode = function (mode) {
        tool.mode = mode;
        if (mode !== "brush") tool.eraser = false;            // shapes are always drawn in the colour
        $(".tool.mode").removeClass("sel").filter(`[data-mode=${mode}]`).addClass("sel");
        $(".tool.eraser").toggleClass("sel", tool.eraser);
    };
    const toggleEraser = function () {
        tool.eraser = !tool.eraser;
        if (tool.eraser) setMode("brush");
        $(".tool.eraser").toggleClass("sel", tool.eraser);
    };

    const clearCard = function () {
        if (!drawingAllowed()) return;
        endStroke();
        clearModel(model("me", G.active));
        markDirty("me", G.active);
        G.bigDirty = true;
        socket.emit("clear", { card: G.active });
    };

    // ---------- items ----------
    // Each item helps the player who uses it (see server.js):
    //   Sticky Note / Red Bird while drawing, Ink Bottle while guessing
    const ITEMS = {
        note: { name: "Sticky Note", a: "a", plural: "Sticky Notes", key: "S", when: "draw" },
        bird: { name: "Red Bird", a: "a", plural: "Red Birds", key: "↓", when: "draw" },
        ink: { name: "Ink Bottle", a: "an", plural: "Ink Bottles", key: "↑", when: "guess" }
    };
    const itemButton = type => document.getElementById(type === "ink" && G.phase === "guess" ? "ik-ink-guess" : "ik-" + type);
    const useItem = function (type) {
        if (!G || G.over) return;
        const it = ITEMS[type];
        const c = FX.centerOf(itemButton(type));
        const say = text => FX.floatText(c.x, c.y - 24, text, "#d9ccf5", 18);
        if (it.when === "draw" ? !drawingAllowed() : G.phase !== "guess") return say(it.when === "draw" ? "Use it while drawing" : "Throw it while guessing!");
        if (G.items[G.you][type] <= 0) return say(`No ${it.plural} left`);
        if (type === "note") {
            const card = G.phase === "flash" ? G.flashCard : G.active;
            if (G.notes[card]) return say("That card already has a note");
            return socket.emit("useItem", { type, card: G.active });
        }
        socket.emit("useItem", { type });
    };

    // ---------- guess phase ----------
    const select = function (card) {
        if (!G || card === null || card === undefined) return;
        G.selected = card;
        $("#opp-guess-grid .card").removeClass("selected");
        $(`#opp-guess-grid .card[data-card=${card}]`).addClass("selected");
        $("#preview-num").text(`Card ${card - G.firstCard + 1}`);
        const xw = G.xray.opp[card];
        $("#preview-xray").text(xw || "").toggleClass("has", !!xw);
        G.previewDirty = true;
        updatePreviewHint();
        const guessed = G.guessedOpp[card];
        $("#guess-input").prop("disabled", !!guessed || G.guessDone).val(G.cheat && xw && !guessed ? xw : "");
        if (guessed) $("#guess-msg").removeClass("bad").addClass("ok").text(`Already guessed: ${guessed}`);
        else $("#guess-msg").removeClass("ok bad").text("");
        if (!guessed && !G.guessDone) $("#guess-input").trigger("focus");
    };
    // Red Bird clue for the card being guessed: on the preview and in the guess box
    const updatePreviewHint = function () {
        const h = G.hints[G.selected];
        $("#preview-hint").text(h ? spaced(h) : "").toggleClass("has", !!h);
        $("#guess-input").attr("placeholder", h ? `Clue: ${spaced(h)}` : "Type your guess and press Enter");
    };
    const nextUnguessed = function (from) {
        const list = batchCards();
        const start = Math.max(0, list.indexOf(from));
        for (let k = 1; k <= list.length; k++) {
            const c = list[(start + k) % list.length];
            if (!G.guessedOpp[c]) return c;
        }
        return null;
    };
    const addHistory = function (card, text, ok) {
        $("#my-guess-history").prepend(`<li class="${ok ? "ok" : ""}">Card ${card - G.firstCard + 1}: ${Lobby.esc(text)} ${ok ? "&#10004;" : "&#10008;"}</li>`);
    };

    // ---------- views / phases ----------
    const showDrawView = function () {
        $("#guess-view").hide();
        $("#draw-view").show();
    };
    const showGuessView = function () {
        $("#draw-view").hide();
        $("#guess-view").show();
        const first = batchCards().find(c => !G.guessedOpp[c]);
        select(first !== undefined ? first : G.firstCard);
    };
    const updateDoneBtn = function () {
        const $b = $("#done-btn");
        if (G.phase === "draw") {
            $b.prop("disabled", G.done && !G.cheat).text(G.done && !G.cheat ? `Waiting for ${G.opp.name}...` : "Done");
        } else if (G.phase === "flash") {
            $b.prop("disabled", !G.cheat).text(G.cheat ? "Done (Fast Forward)" : "Done");
        } else {
            $b.prop("disabled", true).text("Done");
        }
    };

    const onPhase = function (d) {
        G.phase = d.phase;
        G.phaseStart = performance.now();
        G.phaseDur = d.duration;
        G.lastChanceEnd = null;
        G.guessDone = false;
        $("#phase-time").removeClass("urgent");
        $("#done-guess-btn").prop("disabled", false).text("I'm done guessing");
        endStroke();
        $("#deck .card").removeClass("flash-target");
        const labels = { flash: "Flash!", draw: "Draw", guess: "Guess", interlude: "Next batch" };
        $("#phase-label").text(labels[d.phase] || d.phase);

        if (d.phase === "flash") {
            hideOverlay();
            showDrawView();
            $("#opp-status").text(G.cheat ? "Cheat mode: press Done to fast forward." : "");
        } else if (d.phase === "draw") {
            showDrawView();
            setWordHint(G.cheat ? "Fast Forward: your words are on your cards. Press <b>Done</b>!"
                : "Draw from memory! Press <b>Done</b> when finished.");
        } else if (d.phase === "guess") {
            showGuessView();
            setWordHint(`Guess <b style="color:${HEX[G.opp.color]}">${Lobby.esc(G.opp.name)}</b>'s cards!`);
        } else if (d.phase === "interlude") {
            showOverlay("BATCH 2", "Sticky Note (S) and Red Bird (↓) while drawing · Ink Bottle (↑) while guessing");
            setWordHint("Get ready for batch 2...");
        }
        updateDoneBtn();
    };

    const onBatchStart = function (d) {
        G.batch = d.batch;
        G.firstCard = d.firstCard;
        G.h = d.cardsPerBatch;
        G.done = false;
        G.oppDoneShown = false;
        G.locks = {};
        $("#batch-label").text(`Batch ${d.batch + 1} / 2`);
        buildBatch();
        G.active = G.firstCard;
        setActive(G.firstCard, true);
        $("#opp-status").text("");
    };

    const onFlash = function (d) {
        G.myWords[d.card] = d.word;
        G.flashCard = d.card;
        G.word = { start: performance.now(), dur: d.duration };
        // one span per letter, so a Red Bird can pluck single letters off the word
        $("#word-text").removeClass("hint-text pop")
            .html(d.word.split("").map(ch => `<span class="ch">${ch === " " ? "&nbsp;" : Lobby.esc(ch)}</span>`).join(""));
        void document.getElementById("word-text").offsetWidth;
        $("#word-text").addClass("pop");
        $("#word-counter").text(`WORD ${d.index + 1} / ${d.total}`);
        $("#word-cat").text(d.category);
        $("#deck .card").removeClass("flash-target");
        $(`#deck .card[data-card=${d.card}]`).addClass("flash-target");
        Sound.play("tick");
    };

    const updateScores = function (d) {
        G.items = d.items;
        [0, 1].forEach(i => {
            const $box = i === G.you ? $("#pbox-me") : $("#pbox-opp");
            const $s = $box.find(".pscore");
            if (+$s.text() !== d.scores[i]) {
                $s.text(d.scores[i]).addClass("bump");
                setTimeout(() => $s.removeClass("bump"), 200);
            }
            Object.keys(ITEMS).forEach(t => $box.find(`.it.${t} b`).text(d.items[i][t]));
        });
        const mine = d.items[G.you];
        Object.keys(ITEMS).forEach(t => $(`#ik-${t}`).toggleClass("has", mine[t] > 0).find(".cnt").text(mine[t]));
        $("#ik-ink-guess").toggleClass("has", mine.ink > 0).find(".cnt").text(mine.ink);
    };

    const onGuessResult = function (d) {
        const $cards = cardsOf("opp", d.card);
        const el = $(`#opp-guess-grid .card[data-card=${d.card}]`)[0];
        const c = FX.centerOf(el);
        if (d.locked) {
            $("#guess-msg").removeClass("ok").addClass("bad").text("That card is locked for a moment.");
            return;
        }
        if (d.correct) {
            G.guessedOpp[d.card] = d.word;
            $cards.addClass("flipped").removeClass("locked").find(".back").text(d.word);
            Sound.play("correct");
            G.painters.me.trigger("cheer", 1200);
            FX.floatText(c.x, c.y, `+${d.points}`, "#2ee6a0", 30);
            addHistory(d.card, d.text, true);
            $("#guess-msg").removeClass("bad").addClass("ok").text(`Correct! It was "${d.word}".`);
            if (d.item) {
                setTimeout(() => {
                    Sound.play("item");
                    const it = ITEMS[d.item], name = `${it.a} ${it.name}`;
                    FX.floatText(c.x, c.y - 30, `Got ${name}!`, "#ffc93c", 22);
                    // Ink is thrown while guessing (now); the others while drawing (batch 2, if there is one left)
                    toast(d.item === "ink" ? `You got ${name}! Throw it now with ↑ to slow down their guessing.`
                        : G.batch === 0 ? `You got ${name}! Use it with ${it.key} while drawing in batch 2.`
                            : `You got ${name}! Keep it for bonus points at the end.`);
                }, 350);
            }
            const next = nextUnguessed(d.card);
            if (next !== null) setTimeout(() => select(next), 250);
            else $("#guess-input").prop("disabled", true);
        } else {
            G.locks[d.card] = performance.now() + d.lock;
            $cards.removeClass("shake");
            if ($cards[0]) void $cards[0].offsetWidth;
            $cards.addClass("shake locked");
            setTimeout(() => $cards.removeClass("shake"), 460);
            Sound.play("wrong");
            G.painters.me.trigger("sad", 1000);
            addHistory(d.card, d.text, false);
            $("#guess-msg").removeClass("ok").addClass("bad").text(`Not "${d.text}". Locked for 2 seconds.`);
        }
    };

    const onOppGuess = function (d) {
        const num = d.card - G.firstCard + 1;
        $("#guess-feed").prepend(`<li class="${d.correct ? "ok" : "bad"}">${Lobby.esc(G.opp.name)} guessed "${Lobby.esc(d.text)}" on card ${num} ${d.correct ? "&#10004;" : "&#10008;"}</li>`);
        const el = $(`#mine-guessed .card[data-card=${d.card}]`)[0];
        const c = FX.centerOf(el);
        FX.floatText(c.x, c.y - 10, d.correct ? `+${d.points}` : d.text, d.correct ? "#2ee6a0" : HEX[G.opp.color], 18);
        G.painters.opp.trigger(d.correct ? "cheer" : "sad", d.correct ? 1200 : 1000);
        if (d.correct) {
            G.guessedMine[d.card] = G.myWords[d.card] || "?";
            cardsOf("me", d.card).addClass("flipped").find(".back").text(G.guessedMine[d.card]);
            Sound.play("flip");
        }
    };

    // Item animations. The server tells both players at the same moment and every animation has a
    // fixed length, so the thrower's screen and the target's screen play the same moments together.
    const WINDUP = 260;
    const noteSpot = function (card) {          // where a Sticky Note lands on one of your own cards
        const big = card === G.active && $("#draw-view").is(":visible");
        const r = FX.rectOf(big ? document.querySelector(".big-wrap") : visibleCard("me", card));
        if (!r) return G.painters.me.hand();
        return big ? { x: r.x + r.w - 70, y: r.y + 62 } : { x: r.x + r.w - 12, y: r.y + 12 };
    };
    const slap = $el => { $el.removeClass("slap"); if ($el[0]) void $el[0].offsetWidth; $el.addClass("slap has"); };

    // You used an item
    const onItemThrown = function (d) {
        const me = G.painters.me, opp = G.painters.opp;
        me.trigger("throw", 700);
        if (d.type === "note") {
            // Sticky Note: slapped onto your own card, with the word written on it
            Sound.play("whoosh");
            const to = noteSpot(d.card);
            FX.sticky(me.hand(), to, d.word, () => {
                if (!G) return;
                G.notes[d.card] = d.word;
                slap(cardsOf("me", d.card).find(".note-tag"));
                if (d.card === G.active) slap($("#big-note").text(d.word));
                Sound.play("flip");
                FX.floatText(to.x, to.y - 34, "Noted!", "#ffe45c", 22);
            });
            return;
        }
        const hand = me.hand();
        FX.floatText(hand.x, hand.y - 40, d.type === "ink" ? "Ink away!" : "Go get 'em, bird!", HEX[G.me.color], 22);
        setTimeout(() => {
            if (!G) return;
            if (d.type === "bird") {
                // Red Bird: flies to the opponent, pulls the letters out of their side, then drops them on their card
                Sound.play("bird");
                const box = FX.rectOf(document.getElementById("pbox-opp")) || { x: 960, y: 10, w: 300, h: 100 };
                const grab = { x: box.x + box.w * 0.42, y: box.y + box.h * 0.35 };
                const n = d.steal.length;
                const letters = d.steal.map((s, i) => ({ ch: s.ch, x: grab.x + (i - (n - 1) / 2) * 34, y: box.y + box.h - 14 }));
                const cardCenter = () => { const r = FX.rectOf(visibleCard("opp", d.card)); return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null; };
                FX.birdSteal({
                    from: me.hand(), grab, letters,
                    dest: () => { const c = cardCenter(); return c ? { x: c.x, y: c.y - 48 } : null; },
                    onGrab: () => { if (G) opp.trigger("duck", 900); },
                    onArrive: () => {
                        if (!G) return;
                        G.hints[d.card] = d.pattern;
                        slap(cardsOf("opp", d.card).find(".hint-tag").text(spaced(d.pattern)));
                        if (G.selected === d.card) updatePreviewHint();
                        const c = cardCenter() || grab;
                        Sound.play("item");
                        FX.ring(c.x, c.y, "#ff5f7a");
                        FX.floatText(c.x, c.y - 30, `+${n} letter${n === 1 ? "" : "s"}!`, "#ffe45c", 22);
                    }
                });
            } else {
                // Ink Bottle: lands on the opponent while they are guessing
                Sound.play("whoosh");
                FX.projectile("ink", me.hand(), opp.hand(), 650, () => {
                    if (!G) return;
                    const h = opp.hand();
                    FX.ring(h.x, h.y, HEX[G.opp.color]);
                    Sound.play("splat");
                    opp.trigger("splat", 2500);
                    FX.floatText(h.x - 40, h.y + 40, "Splat!", "#d9ccf5", 24);
                });
            }
        }, WINDUP);
    };

    // The opponent used an item
    const onItemHit = function (d) {
        const me = G.painters.me, opp = G.painters.opp;
        opp.trigger("throw", 700);
        if (d.type === "note") {
            // you only see that they stuck a note on their card, not the word
            const r = FX.rectOf(visibleCard("opp", d.card));
            const to = r ? { x: r.x + r.w - 14, y: r.y + 14 } : opp.hand();
            FX.sticky(opp.hand(), to, "", () => {
                if (!G) return;
                G.oppNotes[d.card] = true;
                slap(cardsOf("opp", d.card).find(".note-tag"));
                Sound.play("flip");
                FX.floatText(to.x - 30, to.y - 20, "Sticky Note!", "#ffe45c", 18);
            });
            return;
        }
        setTimeout(() => {
            if (!G) return;
            if (d.type === "bird") {
                // the bird swoops in and plucks letters off your word (or out of the card you are drawing)
                Sound.play("bird");
                me.trigger("duck", FX.BIRD_TIME);
                const spans = $("#word-text .ch");
                let letters;
                if (G.phase === "flash" && G.flashCard === d.card && spans.length) {
                    letters = d.steal.map(s => { const c = FX.centerOf(spans[s.i]); return { ch: s.ch, x: c.x, y: c.y }; });
                } else {
                    const big = d.card === G.active && $("#draw-view").is(":visible");
                    const r = FX.rectOf(big ? document.querySelector(".big-wrap") : visibleCard("me", d.card)) || { x: 300, y: 300, w: 200, h: 150 };
                    letters = d.steal.map((s, i) => ({ ch: s.ch, x: r.x + r.w / 2 + (i - (d.steal.length - 1) / 2) * 34, y: r.y + Math.min(r.h * 0.4, 120) }));
                }
                const cx = letters.reduce((a, l) => a + l.x, 0) / letters.length;
                const grab = { x: cx, y: Math.min(...letters.map(l => l.y)) - 52 };
                FX.birdSteal({
                    from: opp.hand(), grab, letters, dest: () => opp.hand(),
                    onGrab: () => {
                        if (!G) return;
                        if (G.flashCard === d.card) d.steal.forEach(s => $("#word-text .ch").eq(s.i).addClass("stolen"));
                        FX.floatText(grab.x, grab.y - 36, "Letters stolen!", "#ff5f7a", 22);
                    },
                    onArrive: () => { if (G) { const h = opp.hand(); FX.ring(h.x, h.y, "#ff5f7a"); } }
                });
            } else {
                // ink over your guessing screen: scrub it off with the mouse
                Sound.play("whoosh");
                const guessing = $("#guess-view").is(":visible");
                const rect = FX.rectOf(document.querySelector(guessing ? ".preview-wrap" : ".big-wrap"));
                if (!rect) return;
                FX.projectile("ink", opp.hand(), { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, 600, () => {
                    if (!G) return;
                    Sound.play("splat");
                    FX.splat(rect, 4500, 0.55);
                    const grid = FX.rectOf(document.getElementById("opp-guess-grid"));
                    if (guessing && grid) FX.splat(grid, 4500, 0.16);
                    me.trigger("splat", 3000);
                    FX.floatText(rect.x + rect.w / 2, rect.y - 8, "Scrub it off with your mouse!", "#ffe45c", 20);
                });
            }
        }, WINDUP);
    };

    // ---------- the guess stage ends because of what players do ----------
    // One player pressed "Done Guessing": the other gets a last chance (lastChance ms), or it ends now
    const onGuessDone = function (d) {
        const mine = d.player === G.you, secs = Math.round(d.lastChance / 1000);
        if (d.lastChance > 0) {
            G.lastChanceEnd = performance.now() + d.lastChance;
            G.lastChanceDur = d.lastChance;
            $("#phase-time").addClass("urgent");
        }
        if (mine) {
            G.guessDone = true;
            $("#guess-input").prop("disabled", true);
            $("#done-guess-btn").prop("disabled", true).text("Done ✔");
            setWordHint(d.lastChance > 0 ? `You're done! <b style="color:${HEX[G.opp.color]}">${Lobby.esc(G.opp.name)}</b> has ${secs} seconds left...` : "Both players are done!");
        } else {
            Sound.play("beep");
            G.painters.opp.trigger("cheer", 900);
            setWordHint(d.lastChance > 0 ? `<b style="color:${HEX[G.opp.color]}">${Lobby.esc(G.opp.name)}</b> is done &ndash; last chance, ${secs} seconds!` : "Both players are done!");
            toast(d.lastChance > 0 ? `${G.opp.name} is done guessing. You have ${secs} seconds left!` : `${G.opp.name} is done too.`);
        }
    };
    // Somebody guessed every card: the stage ends for both
    const onSweep = function (d) {
        const mine = d.player === G.you;
        (mine ? G.painters.me : G.painters.opp).trigger("cheer", 1600);
        setWordHint(mine ? "Clean sweep! You guessed every card!" : `<b style="color:${HEX[G.opp.color]}">${Lobby.esc(G.opp.name)}</b> guessed all your cards!`);
        $("#guess-input").prop("disabled", true);
        $("#done-guess-btn").prop("disabled", true);
        Sound.play("fanfare");
    };

    const onCheatState = function (d) {
        if (d.player === G.you) {
            G.cheat = d.on;
            $("#stage").toggleClass("cheat-on", d.on);
            toast(d.on ? "Cheat mode ON (press F2 or ` to turn it off)" : "Cheat mode OFF");
            if (G.phase === "flash") $("#opp-status").text(d.on ? "Cheat mode: press Done to fast forward." : "");
            if (G.phase === "guess" && d.on) select(G.selected);
        } else {
            $("#pbox-opp").toggleClass("cheating", d.on);
            toast(d.on ? `${G.opp.name} turned on cheat mode!` : `${G.opp.name} turned off cheat mode.`);
        }
        updateDoneBtn();
    };

    const onCheatData = function (d) {
        d.myWords.forEach(w => { G.xray.me[w.card] = w.word; G.myWords[w.card] = w.word; });
        d.oppWords.forEach(w => { G.xray.opp[w.card] = w.word; });
        $(".card").each(function () {
            const side = $(this).data("side"), card = $(this).data("card");
            const word = G.xray[side][card];
            if (word) $(this).find(".xray").text(word).addClass("has");
        });
        if (G.active !== undefined) {
            const xw = G.xray.me[G.active];
            $("#big-xray").text(xw || "").toggleClass("has", !!xw);
        }
        if (G.phase === "guess") select(G.selected);
    };

    // ---------- quitting ----------
    const quitOpen = () => $("#quit-confirm").is(":visible");
    const showQuit = function () {
        if (!G || G.over) return;
        endStroke();
        if (document.activeElement) document.activeElement.blur();   // so Enter can't submit a guess
        $("#quit-confirm").css("display", "flex");
        $("#quit-no").trigger("focus");                               // the safe choice is the default
    };
    const hideQuit = () => $("#quit-confirm").hide();
    const quitGame = function () {
        hideQuit();
        if (!G || G.over) return;
        G = null;               // ignore anything still on its way from this game
        FX.clear();
        socket.emit("quitGame", () => Lobby.refreshTop());   // the quit is on the leaderboard by now
        Lobby.clearRoom();
        Main.showPage("home");
        Main.toast("You quit the game. It counts as a loss on the leaderboard.");
    };

    // ---------- render loop ----------
    const render = function () {
        if (G && $("#game-page").is(":visible")) {
            const now = performance.now();
            // big card
            if (G.bigDirty && G.active !== undefined) {
                const ctx = document.getElementById("big-canvas").getContext("2d");
                ctx.drawImage(model("me", G.active), 0, 0);
                // the shape being dragged out (not part of the card until you let go)
                const pts = G.shape && G.shape.card === G.active ? shapePoints(G.shape) : null;
                if (pts) drawPts(ctx, G.shape.c, G.shape.w, pts);
                G.bigDirty = false;
            }
            // thumbnails
            G.dirty.forEach(key => {
                const [side, card] = key.split(":");
                (G.displays[side][card] || []).forEach(cv => cv.getContext("2d").drawImage(model(side, +card), 0, 0, cv.width, cv.height));
                if (side === "opp" && +card === G.selected) G.previewDirty = true;
            });
            G.dirty.clear();
            if (G.previewDirty && G.selected !== undefined && G.selected !== null) {
                document.getElementById("preview-canvas").getContext("2d").drawImage(model("opp", G.selected), 0, 0);
                G.previewDirty = false;
            }
            // timers
            let left = G.phaseDur - (now - G.phaseStart);
            const lastChance = G.lastChanceEnd && G.lastChanceEnd - now < left;
            if (lastChance) left = G.lastChanceEnd - now;
            $("#phase-time").text(G.phase === "countdown" ? "" : fmtTime(left));
            let frac = 0;
            if (G.phase === "flash" && G.word) frac = 1 - (now - G.word.start) / G.word.dur;
            else if (lastChance) frac = left / G.lastChanceDur;
            else if (G.phaseDur) frac = left / G.phaseDur;
            $("#word-bar-fill").css("width", Math.max(0, Math.min(1, frac)) * 100 + "%");
            // lock countdowns
            for (const card in G.locks) {
                const ms = G.locks[card] - now;
                const $c = cardsOf("opp", card);
                if (ms <= 0) { $c.removeClass("locked"); delete G.locks[card]; }
                else $c.find(".lock").text((ms / 1000).toFixed(1) + "s");
            }
        }
        requestAnimationFrame(render);
    };

    // Painters and brush cursors, drawn on the FX canvas every frame
    const drawScene = function (ctx, dt, time) {
        if (!G || !G.painters) return;
        // painters: drawing / thinking / idle unless a reaction is playing
        const now = performance.now();
        const oc = G.oppCursor;
        if (G.phase === "guess") {
            G.painters.me.base = "think";
            G.painters.opp.base = "think";
        } else if (drawingAllowed()) {
            G.painters.me.base = G.lastDrawAt && now - G.lastDrawAt < 400 ? "draw" : "idle";
            G.painters.opp.base = oc && oc.down && now - oc.t < 400 ? "draw" : "idle";
        } else {
            G.painters.me.base = "idle";
            G.painters.opp.base = "idle";
        }
        G.painters.me.draw(ctx, time);
        G.painters.opp.draw(ctx, time);
        drawCursors(ctx, dt, time);
    };

    const drawCursors = function (ctx, dt, time) {
        if (!G || !drawingAllowed() || !$("#draw-view").is(":visible")) return;
        // my brush
        if (G.myCursor && G.myCursor.inside) {
            const r = FX.rectOf(document.getElementById("big-canvas"));
            if (r) {
                const x = r.x + G.myCursor.x * r.w, y = r.y + G.myCursor.y * r.h;
                if (tool.mode === "brush") {
                    const bob = G.stroke ? 0 : Math.sin(time / 180) * 3;
                    FX.drawBrush(ctx, G.me.color, x, y, bob, 1);
                    if (G.stroke && Math.random() < 0.25) FX.drop(x, y, HEX[G.me.color]);
                } else {
                    drawShapeCursor(ctx, x, y);
                }
            }
        }
        // opponent's brush on their live thumbnail
        const oc = G.oppCursor;
        if (oc && performance.now() - oc.t < 2500) {
            const el = $(`#opp-live .card[data-card=${oc.card}]`)[0];
            const r = FX.rectOf(el);
            if (r) {
                const tx = r.x + oc.x * r.w, ty = r.y + oc.y * r.h;
                if (!G.oppDraw) G.oppDraw = { x: tx, y: ty };
                G.oppDraw.x += (tx - G.oppDraw.x) * Math.min(1, dt / 60);
                G.oppDraw.y += (ty - G.oppDraw.y) * Math.min(1, dt / 60);
                const bob = oc.down ? 0 : Math.sin(time / 180) * 2;
                FX.drawBrush(ctx, G.opp.color, G.oppDraw.x, G.oppDraw.y, bob, 0.62);
                if (oc.down && Math.random() < 0.2) FX.drop(G.oppDraw.x, G.oppDraw.y, HEX[G.opp.color]);
            }
        }
    };

    // Crosshair with a little picture of the shape tool
    const drawShapeCursor = function (ctx, x, y) {
        ctx.save();
        ctx.lineCap = "round";
        [["#1b1030", 5], ["#ffffff", 2]].forEach(([c, w]) => {
            ctx.strokeStyle = c; ctx.lineWidth = w;
            ctx.beginPath();
            ctx.moveTo(x - 11, y); ctx.lineTo(x - 4, y); ctx.moveTo(x + 4, y); ctx.lineTo(x + 11, y);
            ctx.moveTo(x, y - 11); ctx.lineTo(x, y - 4); ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 11);
            ctx.stroke();
        });
        const ix = x + 14, iy = y + 14, s = 14;
        ctx.strokeStyle = tool.color === "#ffffff" ? "#1b1030" : tool.color;
        ctx.lineWidth = 2.5; ctx.lineJoin = "round";
        ctx.beginPath();
        if (tool.mode === "rect") ctx.rect(ix, iy, s, s);
        else if (tool.mode === "tri") { ctx.moveTo(ix + s / 2, iy); ctx.lineTo(ix + s, iy + s); ctx.lineTo(ix, iy + s); ctx.closePath(); }
        else ctx.arc(ix + s / 2, iy + s / 2, s / 2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    };

    // ---------- init / socket ----------
    const buildTools = function () {
        const $colors = $(".tools .colors").empty();
        PALETTE.forEach((c, i) => $colors.append(`<div class="swatch ${i === 0 ? "sel" : ""}" data-color="${c}" style="background:${c}"></div>`));
        const $sizes = $(".tools .sizes").empty();
        SIZES.forEach(s => $sizes.append(`<div class="size-btn ${s === tool.size ? "sel" : ""}" data-size="${s}"><span style="width:${Math.min(22, s)}px;height:${Math.min(22, s)}px"></span></div>`));
        $(".tools").on("click", ".swatch", function () {
            tool.color = $(this).data("color"); tool.eraser = false;
            $(".swatch").removeClass("sel"); $(this).addClass("sel"); $(".tool.eraser").removeClass("sel");
        });
        $(".tools").on("click", ".size-btn", function () {
            tool.size = +$(this).data("size");
            $(".size-btn").removeClass("sel"); $(this).addClass("sel");
        });
        $(".tools").on("click", ".tool.mode", function () { setMode($(this).data("mode")); this.blur(); });
        $(".tool.eraser").on("click", function () { toggleEraser(); this.blur(); });
        $(".tool.clear").on("click", clearCard);
    };

    const init = function (s) {
        socket = s;
        FX.init();
        FX.setPersistent(drawScene);
        buildTools();
        requestAnimationFrame(render);
        $(window).on("resize", fitStage);

        // drawing on the big card
        const big = document.getElementById("big-canvas");
        let lastCursor = 0;
        big.addEventListener("pointerdown", e => {
            if (!drawingAllowed() || e.button !== 0) return;
            big.setPointerCapture(e.pointerId);
            if (tool.mode === "brush") startStroke(pointerPos(e));
            else startShape(pointerPos(e), e.shiftKey);
        });
        big.addEventListener("pointermove", e => {
            if (!G) return;
            const p = pointerPos(e);
            G.myCursor = { x: p[0], y: p[1], inside: true };
            if (G.stroke && drawingAllowed()) addPoint(p);
            if (G.shape && drawingAllowed()) {
                G.shape.to = p;
                G.shape.even = e.shiftKey;
                G.lastDrawAt = performance.now();
                G.bigDirty = true;
            }
            const now = performance.now();
            if (now - lastCursor > 50 && drawingAllowed()) {
                lastCursor = now;
                socket.emit("cursor", { card: G.active, x: p[0], y: p[1], down: !!(G.stroke || G.shape) });
            }
        });
        // Shift switches between box-shaped and perfectly even shapes while you drag
        $(document).on("keydown keyup", e => {
            if (e.key === "Shift" && G && G.shape) { G.shape.even = e.type === "keydown"; G.bigDirty = true; }
        });
        const up = () => endStroke();
        big.addEventListener("pointerup", up);
        big.addEventListener("pointercancel", up);
        big.addEventListener("pointerleave", () => { if (G && G.myCursor) G.myCursor.inside = false; });
        big.addEventListener("pointerenter", () => { if (G && G.myCursor) G.myCursor.inside = true; });
        setInterval(() => { if (G && G.stroke) flushStroke(); }, 40);

        // deck
        $("#deck").on("click", ".card", function () { if (drawingAllowed()) setActive(+$(this).data("card")); });
        $("#deck-prev").on("click", () => drawingAllowed() && setActive(G.active - 1));
        $("#deck-next").on("click", () => drawingAllowed() && setActive(G.active + 1));
        $("#done-btn").on("click", function () {
            if (!G) return;
            socket.emit("done");
            G.done = true;
            updateDoneBtn();
            this.blur();
        });

        // guessing
        $("#opp-guess-grid").on("click", ".card", function () { select(+$(this).data("card")); });
        $("#guess-form").on("submit", function (e) {
            e.preventDefault();
            if (!G || G.phase !== "guess" || G.guessDone) return;
            const text = $("#guess-input").val().trim();
            if (!text || G.selected === null || G.selected === undefined) return;
            if (G.guessedOpp[G.selected]) return;
            if (G.locks[G.selected]) {
                $("#guess-msg").removeClass("ok").addClass("bad").text("That card is locked for a moment.");
                return;
            }
            socket.emit("guess", { card: G.selected, text });
            $("#guess-input").val("");
        });

        // items: buttons as well as keys
        $("#ik-note, #ik-bird, #ik-ink").on("click", function () { this.blur(); useItem(this.id.slice(3)); });
        $("#ik-ink-guess").on("click", () => { useItem("ink"); $("#guess-input").trigger("focus"); });
        $("#done-guess-btn").on("click", function () {
            if (!G || G.phase !== "guess" || G.guessDone) return;
            $(this).prop("disabled", true);
            socket.emit("doneGuessing");
        });
        // scrub ink off your guessing screen
        $("#stage").on("pointermove", function (e) {
            if (!G || G.phase !== "guess") return;
            const p = FX.toStage(e.clientX, e.clientY);
            FX.wipe(p.x, p.y);
        });

        // quitting
        $("#quit-btn").on("click", function () { this.blur(); showQuit(); });
        $("#quit-no").on("click", hideQuit);
        $("#quit-yes").on("click", quitGame);

        // keyboard
        $(document).on("keydown", function (e) {
            if (!G || G.over || !$("#game-page").is(":visible")) return;
            if (e.key === "Escape") {
                e.preventDefault();
                if (quitOpen()) hideQuit(); else showQuit();
                return;
            }
            if (quitOpen()) return;   // the quit dialog is in front of the game
            // Cheat mode: F2, or the backtick key (top left, under Esc) for laptops where F2 is a brightness key
            if (e.key === "F2" || e.key === "`" || e.code === "Backquote") {
                e.preventDefault();
                socket.emit("cheat");
                return;
            }
            if (drawingAllowed()) {
                if (e.key === "ArrowLeft") { e.preventDefault(); setActive(G.active - 1); }
                else if (e.key === "ArrowRight") { e.preventDefault(); setActive(G.active + 1); }
                else if (e.key === "ArrowDown") { e.preventDefault(); useItem("bird"); }
                else if (e.key === "s" || e.key === "S") { e.preventDefault(); useItem("note"); }
                else if (!e.ctrlKey && !e.metaKey && !e.altKey && "brtce".includes(e.key.toLowerCase()) && e.key.length === 1) {
                    // drawing tools: B brush, R square, T triangle, C circle, E eraser
                    e.preventDefault();
                    const k = e.key.toLowerCase();
                    if (k === "e") toggleEraser();
                    else setMode({ b: "brush", r: "rect", t: "tri", c: "ellipse" }[k]);
                }
                else if (e.key === "ArrowUp") { e.preventDefault(); useItem("ink"); }   // says "throw it while guessing"
            } else if (G.phase === "guess") {
                if (e.key === "Tab") {
                    e.preventDefault();
                    const n = nextUnguessed(G.selected);
                    if (n !== null) select(n);
                } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    useItem("ink");
                }
            }
        });

        // socket events
        socket.on("gameStart", start);
        socket.on("batchStart", d => G && onBatchStart(d));
        socket.on("phase", d => G && onPhase(d));
        socket.on("flash", d => G && onFlash(d));
        socket.on("scores", d => G && updateScores(d));
        socket.on("oppStroke", d => {
            if (!G) return;
            drawPts(model("opp", d.card).getContext("2d"), d.c, d.w, d.pts);
            markDirty("opp", d.card);
        });
        socket.on("oppClear", d => {
            if (!G) return;
            clearModel(model("opp", d.card));
            markDirty("opp", d.card);
        });
        socket.on("oppCursor", d => { if (G) G.oppCursor = Object.assign(d, { t: performance.now() }); });
        socket.on("oppActive", d => {
            if (!G) return;
            $("#opp-live .card").removeClass("active");
            $(`#opp-live .card[data-card=${d.card}]`).addClass("active");
            if (G.phase === "flash" || G.phase === "draw") {
                if (!G.oppDoneShown) $("#opp-status").text(`${G.opp.name} is drawing card ${d.card - G.firstCard + 1}`);
            }
        });
        socket.on("oppDone", () => {
            if (!G) return;
            G.oppDoneShown = true;
            $("#opp-status").text(`${G.opp.name} is done drawing.`);
        });
        socket.on("guessResult", d => G && onGuessResult(d));
        socket.on("oppGuess", d => G && onOppGuess(d));
        socket.on("itemThrown", d => G && onItemThrown(d));
        socket.on("itemHit", d => G && onItemHit(d));
        socket.on("cheatState", d => G && onCheatState(d));
        socket.on("guessDone", d => G && onGuessDone(d));
        socket.on("sweep", d => G && onSweep(d));
        socket.on("cheatData", d => G && onCheatData(d));
        socket.on("gameOver", result => {
            if (!G) return;
            hideQuit();
            G.over = true;
            endStroke();
            Sound.stopMusic();
            Sound.play("fanfare");
            FX.clear();
            GameOver.show(result, G);
        });
    };

    // A new game begins
    const start = function (d) {
        G = {
            you: d.you,
            me: d.players[d.you],
            opp: d.players[1 - d.you],
            settings: d.settings,
            tier: d.tier,
            mult: d.mult,
            h: d.cardsPerBatch,
            firstCard: 0,
            batch: 0,
            phase: "countdown",
            phaseStart: performance.now(),
            phaseDur: d.countdown,
            models: { me: {}, opp: {} },
            displays: { me: {}, opp: {} },
            dirty: new Set(),
            xray: { me: {}, opp: {} },
            myWords: {},
            guessedMine: {},
            guessedOpp: {},
            items: [{ note: 0, bird: 0, ink: 0 }, { note: 0, bird: 0, ink: 0 }],
            notes: {},          // your cards with a Sticky Note: card -> word
            oppNotes: {},       // the opponent's cards with a Sticky Note: card -> true
            hints: {},          // Red Bird clues for the opponent's cards: card -> "e_ep_an_"
            flashCard: null,
            locks: {},
            cheat: false,
            done: false,
            over: false,
            selected: null,
            myCursor: { x: 0.5, y: 0.5, inside: false },
            lastDrawAt: 0
        };
        G.painters = {
            me: Painter.create(G.me.color, "me", G.me.look),
            opp: Painter.create(G.opp.color, "opp", G.opp.look)
        };
        FX.clear();
        hideQuit();
        // colours: you are orange or purple
        const st = document.getElementById("stage").style;
        st.setProperty("--me", HEX[G.me.color]);
        st.setProperty("--opp", HEX[G.opp.color]);
        $("#stage").removeClass("cheat-on");
        $("#pbox-me, #pbox-opp").removeClass("cheating");
        $("#pbox-me .name").text(G.me.name + " (you)");
        $("#pbox-opp .name").text(G.opp.name);
        $(".opp-name").text(G.opp.name);
        updateScores({ scores: [0, 0], items: G.items });
        $("#deck, #opp-live, #mine-guessed, #opp-guess-grid, #guess-feed, #my-guess-history").empty();
        $("#batch-label").text("Batch 1 / 2");
        $("#phase-label").text("Get ready");
        $("#guess-msg").text("");
        setWordHint(`You are <b style="color:${HEX[G.me.color]}">${G.me.color.toUpperCase()}</b>. Remember every word!`);
        const bc = document.getElementById("big-canvas").getContext("2d");
        bc.fillStyle = "#fff"; bc.fillRect(0, 0, W, H);

        Main.showPage("game");
        fitStage();
        showDrawView();
        Sound.startMusic();
        toast("You have a Sticky Note (S) and a Red Bird (↓) for drawing, and an Ink Bottle (↑) for guessing!");

        // 3-2-1 countdown
        const n = Math.round(d.countdown / 1000);
        for (let i = 0; i < n; i++) {
            setTimeout(() => { if (G && G.phase === "countdown") { showOverlay(String(n - i), `You are ${G.me.color.toUpperCase()}`); Sound.play("beep"); } }, i * 1000);
        }
        setTimeout(() => { if (G && G.phase === "countdown") { showOverlay("GO!", "Words incoming..."); Sound.play("go"); } }, d.countdown - 250);
    };

    const getState = () => G;
    const W_H = { W, H };

    return { init, getState, drawPts, W_H, fitStage };
})();
