// ============================================================
//  Game over page: result, statistics, card reveal, leaderboard,
//  rematch / back to home
// ============================================================
const GameOver = (function () {
    let socket = null;
    let result = null, G = null;
    const HEX = { orange: "#ff8a00", purple: "#b98bff" };
    const esc = s => $("<div>").text(s).html();
    const sec = v => v === null || v === undefined ? "-" : v.toFixed(1) + " s";

    const init = function (s) {
        socket = s;
        $("#rematch-btn").on("click", function () {
            socket.emit("rematch");
            $(this).prop("disabled", true);
        });
        $("#home-btn").on("click", function () {
            socket.emit("leaveGame");
            Lobby.clearRoom();
            Lobby.refreshTop();
            Main.showPage("home");
        });
        socket.on("rematchState", d => {
            if (!G) return;
            const meVoted = d.votes.includes(G.me.name), oppVoted = d.votes.includes(G.opp.name);
            if (meVoted && !oppVoted) $("#rematch-msg").text(`Waiting for ${G.opp.name} to accept the rematch...`);
            else if (oppVoted && !meVoted) $("#rematch-msg").html(`<b>${esc(G.opp.name)}</b> wants a rematch!`);
        });
        socket.on("opponentLeft", () => {
            if (!G) return;
            $("#rematch-btn").prop("disabled", true);
            if (result && result.forfeit) return;   // the forfeit message already says they left
            $("#rematch-msg").text(`${G.opp.name} has left the room.`);
        });
        $("#reveal").on("click", ".tile", function () {
            openModal(+$(this).data("p"), +$(this).data("card"));
        });
        $("#modal-close, #modal").on("click", function (e) {
            if (e.target === this) $("#modal").hide();
        });
    };

    // ---------- confetti for the winner ----------
    // Two cannons fire from the bottom corners, then it rains confetti for a few seconds.
    const Confetti = (function () {
        const COLORS = ["#ff8a00", "#8b3dff", "#ffc93c", "#2ee6a0", "#ff5fa2", "#2a9df4", "#ffffff"];
        let canvas, ctx, parts = [], running = false, started = 0, last = 0, W = 0, H = 0;

        const resize = function () {
            const k = window.devicePixelRatio || 1;
            W = window.innerWidth; H = window.innerHeight;
            canvas.width = W * k; canvas.height = H * k;
            ctx.setTransform(k, 0, 0, k, 0, 0);
        };
        const piece = (x, y, angle, speed) => ({
            x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
            w: 6 + Math.random() * 7, h: 4 + Math.random() * 5, round: Math.random() < 0.25,
            color: COLORS[Math.floor(Math.random() * COLORS.length)],
            rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3, flip: Math.random() * Math.PI, vf: 0.08 + Math.random() * 0.12
        });
        const cannons = function (count) {
            for (let i = 0; i < count; i++) {
                const s = 11 + Math.random() * 9, spread = (Math.random() - 0.5) * 0.7;
                parts.push(piece(0, H, -Math.PI / 3 + spread, s));              // bottom left, up and right
                parts.push(piece(W, H, -Math.PI * 2 / 3 + spread, s));          // bottom right, up and left
            }
        };
        const frame = function (time) {
            if (!running) return;
            if (!$("#over-page").is(":visible")) { stop(); return; }       // left the page
            const dt = Math.min(2, (time - (last || time)) / 16.7);
            last = time;
            const age = time - started;
            if (age > 700 && !frame.second) { frame.second = true; cannons(70); }   // second volley
            if (age < 3500) for (let i = 0; i < 3; i++) parts.push(piece(Math.random() * W, -10, Math.PI / 2, 1 + Math.random() * 2));
            ctx.clearRect(0, 0, W, H);
            parts = parts.filter(p => p.y < H + 30 && p.x > -60 && p.x < W + 60);
            parts.forEach(p => {
                p.vy += 0.22 * dt;                                           // gravity
                p.vx *= Math.pow(0.985, dt); p.vy *= Math.pow(0.985, dt);    // air drag
                p.x += (p.vx + Math.sin(p.flip) * 0.6) * dt;                 // flutter
                p.y += p.vy * dt;
                p.rot += p.vr * dt; p.flip += p.vf * dt;
                ctx.save();
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rot);
                ctx.scale(1, Math.cos(p.flip));                              // spinning paper
                ctx.fillStyle = p.color;
                if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.h * 0.7, 0, Math.PI * 2); ctx.fill(); }
                else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
                ctx.restore();
            });
            if (age > 3500 && !parts.length) { stop(); return; }
            requestAnimationFrame(frame);
        };
        const stop = function () {
            running = false;
            parts = [];
            if (ctx) ctx.clearRect(0, 0, W, H);
            $(window).off("resize.confetti");
        };
        const start = function () {
            if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
            canvas = canvas || document.getElementById("confetti");
            ctx = ctx || canvas.getContext("2d");
            stop();
            resize();
            $(window).on("resize.confetti", resize);
            parts = [];
            cannons(110);
            frame.second = false;
            running = true; started = performance.now(); last = 0;
            requestAnimationFrame(frame);
        };
        return { start, stop };
    })();

    const show = function (res, state) {
        result = res;
        G = state;
        Main.showPage("over");
        window.scrollTo(0, 0);
        $("#rematch-btn").prop("disabled", res.forfeit);
        const left = { quit: "quit the game", disconnected: "disconnected" }[res.forfeitReason] || "left the game";
        $("#rematch-msg").text(res.forfeit ? `${G.opp.name} ${left} - you win by forfeit.` : "");

        // ----- banner -----
        const P = res.players;
        let title, color;
        if (res.winner === -1) { title = "IT'S A DRAW!"; color = "linear-gradient(90deg, #c96a00, #5f1fd1)"; }
        else {
            const w = P[res.winner];
            title = res.winner === G.you ? "YOU WIN!" : `${w.name} WINS!`;
            color = w.color === "orange" ? "linear-gradient(90deg, #ff8a00, #c96a00)" : "linear-gradient(90deg, #8b3dff, #5f1fd1)";
        }
        $("#result-banner").css("background", color);
        $("#result-title").text(title);

        // painters: the winner celebrates with a trophy, the loser sits in the rain
        P.forEach((p, i) => {
            const pose = res.winner === -1 ? "cheer" : res.winner === i ? "win" : "lose";
            $(`#res-p${i}`).attr("src", Painter.url(p.look, p.color, pose)).attr("alt", `${p.name} (${pose})`);
            $(`#res-w${i}`).removeClass("win lose").addClass(pose === "lose" ? "lose" : "win");
        });
        let sub = `${esc(P[0].name)} <b style="color:#fff">${P[0].score}</b> : <b style="color:#fff">${P[1].score}</b> ${esc(P[1].name)} &nbsp;&middot;&nbsp; ` +
            `${res.settings.cards} cards &middot; ${Lobby.fmtFlash(res.settings.flash)} per word &middot; ${res.tier} &times;${res.mult}`;
        if (res.forfeit) sub += " &middot; won by forfeit";
        if (res.cheated) sub += " &middot; &#127917; cheat mode used (not counted on the leaderboard)";
        $("#result-sub").html(sub);

        // ----- statistics -----
        const rows = [
            ["Final score", p => p.score, true],
            ["Correct guesses", p => `${p.correct} / ${p.oppCards}`],
            ["Own cards guessed by opponent", p => `${p.ownGuessed} / ${p.oppCards}`],
            ["Guess accuracy", p => p.attempts ? `${p.accuracy}% (${p.correct}/${p.attempts})` : "-"],
            ["Average guess time", p => sec(p.avgTime)],
            ["Fastest guess", p => sec(p.fastest)],
            ["Items earned by guessing / used", p => `${p.itemsEarned} / ${p.itemsUsed}`],
            ["Leftover item bonus", p => p.quit ? "+0 (quit)" : `+${p.leftoverPoints} (${p.leftover} item${p.leftover === 1 ? "" : "s"})`],
            ["Cheat mode used", p => p.cheatUsed ? "Yes &#127917;" : "No"]
        ];
        let html = `<tr><th></th><th class="o">${esc(P[0].name)}${G.you === 0 ? " (you)" : ""}</th><th class="p">${esc(P[1].name)}${G.you === 1 ? " (you)" : ""}</th></tr>`;
        rows.forEach(([label, fn, isScore]) => {
            html += `<tr><th>${label}</th>` + P.map((p, i) => `<td class="${isScore && res.winner === i ? "win" : ""}">${fn(p)}</td>`).join("") + "</tr>";
        });
        $("#stats-table").html(html);

        // ----- leaderboard -----
        const me = P[G.you];
        const row = (r, cls) => `<tr class="${cls}"><td>${r.rank}</td><td>${esc(r.username)}</td><td>${r.bestScore}</td>` +
            `<td>${r.accuracy}%</td><td>${r.wins} / ${r.games}</td><td class="${r.quits ? "quits" : ""}">${r.quits}</td></tr>`;
        let b = "<tr><th>#</th><th>Player</th><th>Best score</th><th>Accuracy</th><th>Wins / Games</th><th>Quits</th></tr>";
        if (!res.leaderboard.length) b += '<tr><td colspan="6" class="gap">No ranked games yet</td></tr>';
        res.leaderboard.forEach(r => { b += row(r, r.username === me.name ? "me" : ""); });
        if (me.rank && me.rank.rank > 10) {
            b += '<tr><td colspan="6" class="gap">...</td></tr>';
            b += row(me.rank, "me");
        }
        $("#board-table").html(b);
        let note = "Ranked by best single-game score (difficulty multiplier applied). Quitting a game counts as a loss.";
        if (res.forfeit && res.cheated) note = `${G.opp.name} left early, so it counts as a loss and a quit for them. Cheat mode was used, so nothing else from this game is recorded.`;
        else if (res.forfeit) note = `${G.opp.name} left early: it counts as a loss and a quit for them, and a win for you.`;
        else if (res.cheated) note = "This game used cheat mode, so it does not count towards the leaderboard.";
        $("#board-note").text(note);

        // ----- card reveal -----
        const $rev = $("#reveal").empty();
        const h = res.cardsPerBatch;
        for (let batch = 0; batch < 2; batch++) {
            const $b = $(`<div class="reveal-batch"><h3>Batch ${batch + 1}</h3></div>`);
            P.forEach((p, pi) => {
                const $row = $(`<div class="reveal-row"><div class="who"><span class="dot ${p.color}"></span>${esc(p.name)}'s cards
                    <small class="hint">(guessed by ${esc(P[1 - pi].name)})</small></div><div class="reveal-cards"></div></div>`);
                for (let i = 0; i < h; i++) {
                    const card = batch * h + i;
                    $row.find(".reveal-cards").append(tile(pi, card, i + 1));
                }
                $b.append($row);
            });
            $rev.append($b);
        }
        Lobby.refreshTop();
        if (res.winner === G.you) Confetti.start();   // only the winner gets confetti
        else Confetti.stop();
    };

    const modelFor = function (pi, card) {
        const side = pi === G.you ? "me" : "opp";
        return G.models[side][card] || null;
    };

    const guessHTML = function (c) {
        if (!c.guesses.length) return '<span class="no">No guesses</span>';
        return c.guesses.map(g => g.correct ? `<span class="yes">${esc(g.text)} &#10004; ${g.t.toFixed(1)}s</span>` : `<s>${esc(g.text)}</s>`).join(" &rarr; ");
    };

    const tile = function (pi, card, num) {
        const c = result.players[pi].cards[card];
        const $t = $(`<div class="tile ${c.guessed ? "ok" : "miss"}" data-p="${pi}" data-card="${card}">
            <canvas width="240" height="180"></canvas>
            <div class="tw"><span>${num}. ${esc(c.word)}</span><small>${esc(c.category)}</small></div>
            <div class="tg">${c.guessed ? "" : '<span class="no">Not guessed</span><br>'}${c.guesses.length ? guessHTML(c) : ""}</div></div>`);
        const m = modelFor(pi, card);
        const ctx = $t.find("canvas")[0].getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, 240, 180);
        if (m) ctx.drawImage(m, 0, 0, 240, 180);
        return $t;
    };

    const openModal = function (pi, card) {
        const c = result.players[pi].cards[card];
        const p = result.players[pi];
        const ctx = document.getElementById("modal-canvas").getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, 600, 450);
        const m = modelFor(pi, card);
        if (m) ctx.drawImage(m, 0, 0);
        $("#modal-info").html(`<div class="mw">${esc(c.word)}</div>
            <div class="hint">Drawn by <b style="color:${HEX[p.color]}">${esc(p.name)}</b> &middot; ${esc(c.category)}</div>
            <div style="margin-top:6px">${c.guessed ? "" : '<span class="no" style="color:#ff4d6d">Not guessed</span><br>'}${c.guesses.length ? guessHTML(c) : ""}</div>`);
        $("#modal").css("display", "flex");
    };

    return { init, show };
})();
