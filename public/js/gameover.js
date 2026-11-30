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
            $("#rematch-msg").text(`${G.opp.name} has left the room.`);
        });
        $("#reveal").on("click", ".tile", function () {
            openModal(+$(this).data("p"), +$(this).data("card"));
        });
        $("#modal-close, #modal").on("click", function (e) {
            if (e.target === this) $("#modal").hide();
        });
    };

    const show = function (res, state) {
        result = res;
        G = state;
        Main.showPage("over");
        window.scrollTo(0, 0);
        $("#rematch-btn").prop("disabled", res.forfeit);
        $("#rematch-msg").text(res.forfeit ? `${G.opp.name} left the game - you win by forfeit.` : "");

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
            $(`#res-p${i}`).attr("src", Painter.src(p.color, pose)).attr("alt", `${p.name} (${pose})`);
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
            ["Items earned / used", p => `${p.itemsEarned} / ${p.itemsUsed}`],
            ["Leftover item bonus", p => `+${p.leftoverPoints} (${p.leftover} item${p.leftover === 1 ? "" : "s"})`],
            ["Cheat mode used", p => p.cheatUsed ? "Yes &#127917;" : "No"]
        ];
        let html = `<tr><th></th><th class="o">${esc(P[0].name)}${G.you === 0 ? " (you)" : ""}</th><th class="p">${esc(P[1].name)}${G.you === 1 ? " (you)" : ""}</th></tr>`;
        rows.forEach(([label, fn, isScore]) => {
            html += `<tr><th>${label}</th>` + P.map((p, i) => `<td class="${isScore && res.winner === i ? "win" : ""}">${fn(p)}</td>`).join("") + "</tr>";
        });
        $("#stats-table").html(html);

        // ----- leaderboard -----
        const me = P[G.you];
        let b = "<tr><th>#</th><th>Player</th><th>Best score</th><th>Accuracy</th><th>Games</th></tr>";
        if (!res.leaderboard.length) b += '<tr><td colspan="5" class="gap">No ranked games yet</td></tr>';
        res.leaderboard.forEach(r => {
            b += `<tr class="${r.username === me.name ? "me" : ""}"><td>${r.rank}</td><td>${esc(r.username)}</td><td>${r.bestScore}</td><td>${r.accuracy}%</td><td>${r.games}</td></tr>`;
        });
        if (me.rank && me.rank.rank > 10) {
            b += '<tr><td colspan="5" class="gap">...</td></tr>';
            b += `<tr class="me"><td>${me.rank.rank}</td><td>${esc(me.name)}</td><td>${me.rank.bestScore}</td><td>${me.rank.accuracy}%</td><td>${me.rank.games}</td></tr>`;
        }
        $("#board-table").html(b);
        $("#board-note").text(res.cheated ? "This game used cheat mode, so it does not count towards the leaderboard."
            : "Ranked by best single-game score (difficulty multiplier applied).");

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
