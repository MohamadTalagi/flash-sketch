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
    const tool = { color: PALETTE[0], size: 10, eraser: false };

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
            <div class="num">${num}</div><div class="xray"></div><div class="lock"></div></div>`);
        const canvas = $c.find("canvas")[0];
        (G.displays[side][card] = G.displays[side][card] || []).push(canvas);
        canvas.getContext("2d").drawImage(model(side, card), 0, 0, res[0], res[1]);
        const word = G.xray[side][card];
        if (word) $c.find(".xray").text(word).addClass("has");
        const guessed = side === "me" ? G.guessedMine[card] : G.guessedOpp[card];
        if (guessed) $c.addClass("flipped").find(".back").text(guessed);
        return $c;
    };
    const cardsOf = (side, card) => $(`.card[data-side=${side}][data-card=${card}]`);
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
        if (!G || !G.stroke) return;
        flushStroke();
        G.stroke = null;
    };

    const clearCard = function () {
        if (!drawingAllowed()) return;
        endStroke();
        clearModel(model("me", G.active));
        markDirty("me", G.active);
        G.bigDirty = true;
        socket.emit("clear", { card: G.active });
    };

    const useItem = function (type) {
        if (!drawingAllowed()) return;
        if (G.items[G.you][type] <= 0) {
            const c = FX.centerOf(document.getElementById(type === "ink" ? "ik-ink" : "ik-bird"));
            FX.floatText(c.x, c.y - 20, type === "ink" ? "No Ink Bottles" : "No Red Birds", "#b6a7d6", 18);
            return;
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
        const guessed = G.guessedOpp[card];
        $("#guess-input").prop("disabled", !!guessed).val(G.cheat && xw && !guessed ? xw : "");
        if (guessed) $("#guess-msg").removeClass("bad").addClass("ok").text(`Already guessed: ${guessed}`);
        else $("#guess-msg").removeClass("ok bad").text("");
        if (!guessed) $("#guess-input").trigger("focus");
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
            showOverlay("BATCH 2", "Got items? Throw them with ↑ and ↓ while drawing!");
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
        G.word = { start: performance.now(), dur: d.duration };
        $("#word-text").removeClass("hint-text pop").text(d.word);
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
            $box.find(".it.ink b").text(d.items[i].ink);
            $box.find(".it.bird b").text(d.items[i].bird);
        });
        const mine = d.items[G.you];
        $("#ik-ink b").text(mine.ink);
        $("#ik-bird b").text(mine.bird);
        $("#ik-ink").toggleClass("has", mine.ink > 0);
        $("#ik-bird").toggleClass("has", mine.bird > 0);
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
                    FX.floatText(c.x, c.y - 30, d.item === "ink" ? "Got an Ink Bottle!" : "Got a Red Bird!", "#ffc93c", 22);
                    toast(d.item === "ink" ? "You got an Ink Bottle! Throw it with ↑ in batch 2." : "You got a Red Bird! Send it with ↓ in batch 2.");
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

    // You threw an item: your painter winds up and throws it at the opponent
    const WINDUP = 260;
    const onItemThrown = function (d) {
        const me = G.painters.me, opp = G.painters.opp;
        me.trigger("throw", 700);
        const hand = me.hand();
        FX.floatText(hand.x, hand.y - 40, d.type === "ink" ? "Ink away!" : "Go, bird!", HEX[G.me.color], 22);
        setTimeout(() => {
            if (!G) return;
            Sound.play(d.type === "ink" ? "whoosh" : "bird");
            const to = d.type === "ink" ? FX.centerOf(document.getElementById("opp-live")) : opp.hand();
            FX.projectile(d.type, me.hand(), to, 650, () => {
                FX.ring(to.x, to.y, HEX[G.opp.color]);
                if (d.type === "ink") { Sound.play("splat"); opp.trigger("splat", 2500); }
                else opp.trigger("duck", 2000);
            });
        }, WINDUP);
    };

    // The opponent threw an item at you: their painter throws, yours gets hit
    const onItemHit = function (d) {
        const me = G.painters.me, opp = G.painters.opp;
        opp.trigger("throw", 700);
        setTimeout(() => {
            if (!G) return;
            if (d.type === "ink") {
                Sound.play("whoosh");
                const wrap = document.querySelector("#draw-view").offsetParent ? document.querySelector(".big-wrap") : document.querySelector(".preview-wrap");
                const rect = FX.rectOf(wrap);
                if (!rect) return;
                FX.projectile("ink", opp.hand(), { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, 600, () => {
                    Sound.play("splat");
                    FX.splat(rect, 3000);
                    me.trigger("splat", 3000);
                });
            } else {
                Sound.play("bird");
                me.trigger("duck", 2600);
                FX.birdCover(() => FX.rectOf(document.getElementById("word-box")), 2000, opp.hand());
            }
        }, WINDUP);
    };

    const onCheatState = function (d) {
        if (d.player === G.you) {
            G.cheat = d.on;
            $("#stage").toggleClass("cheat-on", d.on);
            toast(d.on ? "Cheat mode ON (press F2 to turn it off)" : "Cheat mode OFF");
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

    // ---------- render loop ----------
    const render = function () {
        if (G && $("#game-page").is(":visible")) {
            const now = performance.now();
            // big card
            if (G.bigDirty && G.active !== undefined) {
                const ctx = document.getElementById("big-canvas").getContext("2d");
                ctx.drawImage(model("me", G.active), 0, 0);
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
            const left = G.phaseDur - (now - G.phaseStart);
            $("#phase-time").text(G.phase === "countdown" ? "" : fmtTime(left));
            let frac = 0;
            if (G.phase === "flash" && G.word) frac = 1 - (now - G.word.start) / G.word.dur;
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
                const bob = G.stroke ? 0 : Math.sin(time / 180) * 3;
                FX.drawBrush(ctx, G.me.color, x, y, bob, 1);
                if (G.stroke && Math.random() < 0.25) FX.drop(x, y, HEX[G.me.color]);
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
        $(".tool.eraser").on("click", function () {
            tool.eraser = !tool.eraser;
            $(this).toggleClass("sel", tool.eraser);
        });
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
            startStroke(pointerPos(e));
        });
        big.addEventListener("pointermove", e => {
            if (!G) return;
            const p = pointerPos(e);
            G.myCursor = { x: p[0], y: p[1], inside: true };
            if (G.stroke && drawingAllowed()) addPoint(p);
            const now = performance.now();
            if (now - lastCursor > 50 && drawingAllowed()) {
                lastCursor = now;
                socket.emit("cursor", { card: G.active, x: p[0], y: p[1], down: !!G.stroke });
            }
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
            if (!G || G.phase !== "guess") return;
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

        // keyboard
        $(document).on("keydown", function (e) {
            if (!G || G.over || !$("#game-page").is(":visible")) return;
            if (e.key === "F2") {
                e.preventDefault();
                socket.emit("cheat");
                return;
            }
            if (drawingAllowed()) {
                if (e.key === "ArrowLeft") { e.preventDefault(); setActive(G.active - 1); }
                else if (e.key === "ArrowRight") { e.preventDefault(); setActive(G.active + 1); }
                else if (e.key === "ArrowUp") { e.preventDefault(); useItem("ink"); }
                else if (e.key === "ArrowDown") { e.preventDefault(); useItem("bird"); }
            } else if (G.phase === "guess" && e.key === "Tab") {
                e.preventDefault();
                const n = nextUnguessed(G.selected);
                if (n !== null) select(n);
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
        socket.on("cheatData", d => G && onCheatData(d));
        socket.on("gameOver", result => {
            if (!G) return;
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
            items: [{ ink: 0, bird: 0 }, { ink: 0, bird: 0 }],
            locks: {},
            cheat: false,
            done: false,
            over: false,
            selected: null,
            myCursor: { x: 0.5, y: 0.5, inside: false },
            lastDrawAt: 0
        };
        G.painters = {
            me: Painter.create(G.me.color, "me"),
            opp: Painter.create(G.opp.color, "opp")
        };
        FX.clear();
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
