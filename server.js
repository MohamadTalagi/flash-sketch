// ============================================================
//  Flash Sketch - game server
//  Node.js + Express + express-session + Socket.IO (single server)
//  Run:  npm install   then   node server.js   ->  http://localhost:8000
// ============================================================
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const { createServer } = require("http");
const { Server } = require("socket.io");
const { pickWords } = require("./words");

const PORT = 8000;
const USERS_FILE = path.join(__dirname, "data", "users.json");

// ---------------- Game constants ----------------
const DRAW_TIME = 30000;      // ms to finish drawing after the last flash
const GUESS_TIME = 30000;     // ms for the guess phase
const COUNTDOWN_TIME = 3000;  // 3-2-1 before the game
const INTERLUDE_TIME = 2500;  // pause between batch 1 and batch 2
const WRONG_LOCK = 2000;      // a wrong guess locks that card for the guesser
const ITEM_CHANCE = 0.5;      // chance of an item per correct guess
const MAX_ITEMS = 3;          // items held at once
const POINTS_PER_GUESS = 10;  // to the guesser
const POINTS_PER_DRAWING = 5; // to the painter whose card was guessed
const POINTS_PER_ITEM = 3;    // leftover items at the end

// ---------------- Helpers ----------------
function readUsers() {
    try {
        return JSON.parse(fs.readFileSync(USERS_FILE, "utf-8"));
    } catch (e) {
        return {};
    }
}
function writeUsers(users) {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, "  "));
}
function emptyStats() {
    return { games: 0, wins: 0, bestScore: 0, correct: 0, attempts: 0 };
}

// Difficulty tier from the flash time
function tierFor(flash) {
    if (flash >= 4) return { name: "Relaxed", mult: 0.5 };
    if (flash >= 2) return { name: "Normal", mult: 1 };
    if (flash >= 1) return { name: "Hard", mult: 1.5 };
    return { name: "Nightmare", mult: 2 };
}

// Validate and normalise room settings
function validSettings(s) {
    if (!s) return null;
    const cards = parseInt(s.cards, 10);
    const flash = parseFloat(s.flash);
    if (!Number.isInteger(cards) || cards < 4 || cards > 32 || cards % 2 !== 0) return null;
    if (isNaN(flash) || flash < 0.5 || flash > 8 || Math.round(flash * 2) !== flash * 2) return null;
    if (cards * flash > 64) return null;
    return { cards, flash };
}

// Guess comparison ignores case, spaces and hyphens
function norm(text) {
    return String(text || "").toLowerCase().replace(/[^a-z]/g, "");
}

// ---------------- Express app ----------------
const app = express();
app.use(express.static(path.join(__dirname, "public")));
app.use("/jquery", express.static(path.join(__dirname, "node_modules", "jquery", "dist")));
app.use(express.json());

const gameSession = session({
    secret: "flash-sketch-orange-purple",
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { maxAge: 12 * 60 * 60 * 1000 }
});
app.use(gameSession);

// Register a new account (and sign in straight away)
app.post("/register", (req, res) => {
    const { username, password, confirm } = req.body || {};
    if (!username || !password || !confirm) {
        return res.json({ status: "error", error: "Please fill in every field." });
    }
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
        return res.json({ status: "error", field: "username", error: "Username must be 3-16 letters, numbers or underscores." });
    }
    if (password.length < 6) {
        return res.json({ status: "error", field: "password", error: "Password must be at least 6 characters." });
    }
    if (password !== confirm) {
        return res.json({ status: "error", field: "confirm", error: "Passwords do not match." });
    }
    const users = readUsers();
    const taken = Object.keys(users).some(u => u.toLowerCase() === username.toLowerCase());
    if (taken) {
        return res.json({ status: "error", field: "username", error: "That username is already taken." });
    }
    users[username] = { password: bcrypt.hashSync(password, 10), stats: emptyStats() };
    writeUsers(users);
    req.session.user = { username };
    res.json({ status: "success", user: { username } });
});

// Sign in
app.post("/signin", (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
        return res.json({ status: "error", error: "Please enter your username and password." });
    }
    // Usernames are unique ignoring case (see /register), so match them ignoring case
    // and sign in with the name exactly as it was registered
    const users = readUsers();
    const name = Object.keys(users).find(u => u.toLowerCase() === String(username).toLowerCase());
    const user = name ? users[name] : null;
    if (!user || !bcrypt.compareSync(String(password), user.password)) {
        return res.json({ status: "error", error: "Incorrect username or password." });
    }
    req.session.user = { username: name };
    res.json({ status: "success", user: { username: name } });
});

// Check the browser's login session
app.get("/validate", (req, res) => {
    if (!req.session.user) return res.json({ status: "error", error: "Not signed in." });
    res.json({ status: "success", user: req.session.user });
});

// Sign out
app.get("/signout", (req, res) => {
    if (req.session.user) {
        kickUser(req.session.user.username, false);
        delete req.session.user;
    }
    res.json({ status: "success" });
});

// Global leaderboard (top 10)
app.get("/leaderboard", (req, res) => {
    res.json({ status: "success", leaderboard: buildLeaderboard().slice(0, 10) });
});

function buildLeaderboard() {
    const users = readUsers();
    const rows = [];
    for (const name in users) {
        const s = users[name].stats || emptyStats();
        if (s.games > 0) {
            rows.push({
                username: name,
                bestScore: s.bestScore,
                games: s.games,
                wins: s.wins,
                accuracy: s.attempts ? Math.round((s.correct / s.attempts) * 100) : 0
            });
        }
    }
    rows.sort((a, b) => b.bestScore - a.bestScore || b.accuracy - a.accuracy || b.wins - a.wins);
    rows.forEach((r, i) => (r.rank = i + 1));
    return rows;
}

// ---------------- Socket.IO ----------------
const httpServer = createServer(app);
const io = new Server(httpServer);
io.use((socket, next) => gameSession(socket.request, {}, next));

const online = new Map();   // username -> socket
const rooms = new Map();    // roomId -> room
const userRoom = new Map(); // username -> roomId
let nextRoomId = 1;

function sockOf(name) {
    return online.get(name) || null;
}
function sendTo(name, event, data) {
    const s = sockOf(name);
    if (s) s.emit(event, data);
}

function lobbyState() {
    return {
        online: [...online.keys()].sort(),
        rooms: [...rooms.values()].map(r => ({
            id: r.id,
            host: r.host,
            guest: r.guest,
            cards: r.settings.cards,
            flash: r.settings.flash,
            tier: tierFor(r.settings.flash).name,
            status: r.game ? "playing" : r.guest ? "full" : "open"
        }))
    };
}
function broadcastLobby() {
    io.emit("lobby", lobbyState());
}
function roomState(r) {
    return {
        id: r.id,
        host: r.host,
        guest: r.guest,
        settings: r.settings,
        tier: tierFor(r.settings.flash),
        ready: r.ready
    };
}
function sendRoom(r) {
    [r.host, r.guest].forEach(n => n && sendTo(n, "room", roomState(r)));
}

// Remove a user from whatever room/game they are in
function leaveRoom(name, reason) {
    const id = userRoom.get(name);
    if (!id) return;
    const r = rooms.get(id);
    userRoom.delete(name);
    if (!r) return;
    const other = r.host === name ? r.guest : r.host;

    if (r.game && !r.game.over) {
        // Leaving in the middle of a game = forfeit
        endGame(r.game, r.game.players.findIndex(p => p.name === name));
    }

    if (r.game) {
        // A game has started in this room: close the room for both
        rooms.delete(id);
        if (other) {
            userRoom.delete(other);
            sendTo(other, "opponentLeft", { reason: reason || "left" });
        }
    } else if (r.host === name) {
        // Host left the waiting room: close it
        rooms.delete(id);
        if (other) {
            userRoom.delete(other);
            sendTo(other, "room", null);
            sendTo(other, "notice", "The host closed the room.");
        }
    } else {
        // Guest left the waiting room
        r.guest = null;
        r.ready = {};
        sendRoom(r);
    }
    sendTo(name, "room", null);
    broadcastLobby();
}

// Sign out / signed in elsewhere
function kickUser(name, notify) {
    const s = online.get(name);
    if (s) {
        leaveRoom(name, "disconnected");
        online.delete(name);
        if (notify) s.emit("kicked");
        s.disconnect(true);
        broadcastLobby();
    }
}

io.on("connection", socket => {
    const user = socket.request.session && socket.request.session.user;
    if (!user) {
        socket.disconnect(true);
        return;
    }
    const name = user.username;

    // One window per account: the newest window takes over
    if (online.has(name) && online.get(name) !== socket) {
        const old = online.get(name);
        leaveRoom(name, "disconnected");
        old.emit("kicked");
        old.disconnect(true);
    }
    online.set(name, socket);
    broadcastLobby();

    socket.on("getLobby", () => socket.emit("lobby", lobbyState()));

    // ----- Lobby & pair up -----
    socket.on("createRoom", settings => {
        if (userRoom.has(name)) return socket.emit("notice", "You are already in a room.");
        const s = validSettings(settings);
        if (!s) return socket.emit("notice", "Those settings are not allowed.");
        const r = { id: nextRoomId++, host: name, guest: null, settings: s, ready: {}, game: null, rematch: {} };
        rooms.set(r.id, r);
        userRoom.set(name, r.id);
        sendRoom(r);
        broadcastLobby();
    });

    socket.on("updateSettings", settings => {
        const r = rooms.get(userRoom.get(name));
        if (!r || r.host !== name || r.game) return;
        const s = validSettings(settings);
        if (!s) return socket.emit("notice", "Those settings are not allowed.");
        r.settings = s;
        r.ready = {}; // settings changed: both must ready again
        sendRoom(r);
        broadcastLobby();
    });

    socket.on("joinRoom", id => {
        if (userRoom.has(name)) return socket.emit("notice", "You are already in a room.");
        const r = rooms.get(parseInt(id, 10));
        if (!r) return socket.emit("notice", "That room no longer exists.");
        if (r.guest || r.game) return socket.emit("notice", "That room is full.");
        if (r.host === name) return;
        r.guest = name;
        r.ready = {};
        userRoom.set(name, r.id);
        sendRoom(r);
        broadcastLobby();
    });

    socket.on("leaveRoom", () => leaveRoom(name));

    socket.on("ready", () => {
        const r = rooms.get(userRoom.get(name));
        if (!r || r.game || !r.guest) return;
        r.ready[name] = !r.ready[name];
        sendRoom(r);
        if (r.ready[r.host] && r.ready[r.guest]) startGame(r);
    });

    // ----- In-game messages -----
    const myGame = () => {
        const r = rooms.get(userRoom.get(name));
        if (!r || !r.game || r.game.over) return null;
        return r.game;
    };
    const me = g => g.players.find(p => p.name === name);
    const opp = g => g.players.find(p => p.name !== name);
    const ownCardInBatch = (g, card) =>
        Number.isInteger(card) && card >= g.batch * g.h && card < (g.batch + 1) * g.h;

    socket.on("stroke", d => {
        const g = myGame();
        if (!g || !d || (g.phase !== "flash" && g.phase !== "draw")) return;
        if (!ownCardInBatch(g, d.card) || !Array.isArray(d.pts) || d.pts.length > 400) return;
        const pts = d.pts.filter(p => Array.isArray(p) && p.length === 2).map(p => [+p[0], +p[1]]);
        sendTo(opp(g).name, "oppStroke", { card: d.card, c: String(d.c).slice(0, 9), w: +d.w || 4, pts });
    });

    socket.on("clear", d => {
        const g = myGame();
        if (!g || !d || (g.phase !== "flash" && g.phase !== "draw") || !ownCardInBatch(g, d.card)) return;
        sendTo(opp(g).name, "oppClear", { card: d.card });
    });

    socket.on("cursor", d => {
        const g = myGame();
        if (!g || !d) return;
        const s = sockOf(opp(g).name);
        if (s) s.volatile.emit("oppCursor", { card: d.card, x: +d.x, y: +d.y, down: !!d.down });
    });

    socket.on("active", d => {
        const g = myGame();
        if (!g || !d) return;
        sendTo(opp(g).name, "oppActive", { card: d.card });
    });

    socket.on("done", () => {
        const g = myGame();
        if (!g) return;
        const p = me(g);
        if (g.phase === "flash" && p.cheat) return startGuess(g);  // Fast Forward
        if (g.phase !== "draw") return;
        p.done = true;
        sendTo(opp(g).name, "oppDone");
        if (p.cheat || g.players.every(q => q.done)) startGuess(g);
    });

    socket.on("guess", d => {
        const g = myGame();
        if (!g || !d || g.phase !== "guess") return;
        handleGuess(g, me(g), opp(g), d.card, d.text);
    });

    socket.on("useItem", d => {
        const g = myGame();
        if (!g || !d || (g.phase !== "flash" && g.phase !== "draw")) return;
        const p = me(g);
        const type = d.type === "bird" ? "bird" : "ink";
        if (p.items[type] <= 0) return;
        p.items[type]--;
        p.itemsUsed++;
        sendTo(opp(g).name, "itemHit", { type });
        socket.emit("itemThrown", { type });
        sendScores(g);
    });

    socket.on("cheat", () => {
        const g = myGame();
        if (!g) return;
        const p = me(g);
        p.cheat = !p.cheat;
        if (p.cheat) p.cheatUsed = true;
        g.players.forEach(q => sendTo(q.name, "cheatState", { player: p.index, on: p.cheat }));
        if (p.cheat) sendCheatData(g, p);
    });

    // ----- Game over page -----
    socket.on("rematch", () => {
        const r = rooms.get(userRoom.get(name));
        if (!r || !r.game || !r.game.over) return;
        r.rematch[name] = true;
        [r.host, r.guest].forEach(n => sendTo(n, "rematchState", { votes: Object.keys(r.rematch) }));
        if (r.rematch[r.host] && r.rematch[r.guest]) startGame(r);
    });

    socket.on("leaveGame", () => leaveRoom(name));

    socket.on("disconnect", () => {
        if (online.get(name) === socket) {
            leaveRoom(name, "disconnected");
            online.delete(name);
            broadcastLobby();
        }
    });
});

// ============================================================
//  Game engine (server is in charge of words, timers, scores)
// ============================================================
function makePlayer(name, color, index, words) {
    return {
        name, color, index,
        words,                                   // [{word, category}] one per card
        cards: words.map(w => ({ word: w.word, category: w.category, guessed: false, guessTime: null, guesses: [] })),
        score: 0,
        items: { ink: 0, bird: 0 },
        itemsEarned: 0,
        itemsUsed: 0,
        correct: 0,
        attempts: 0,
        guessTimes: [],
        locks: {},
        done: false,
        cheat: false,
        cheatUsed: false
    };
}

function startGame(r) {
    const { cards, flash } = r.settings;
    const tier = tierFor(flash);
    const words = pickWords(cards * 2);
    const g = {
        room: r,
        settings: r.settings,
        tier: tier.name,
        mult: tier.mult,
        h: cards / 2,                // cards per batch
        players: [
            makePlayer(r.host, "orange", 0, words.slice(0, cards)),
            makePlayer(r.guest, "purple", 1, words.slice(cards))
        ],
        batch: 0,
        phase: "countdown",
        phaseId: 0,
        phaseStart: Date.now(),
        timers: [],
        over: false
    };
    r.game = g;
    r.ready = {};
    r.rematch = {};

    g.players.forEach(p => {
        sendTo(p.name, "gameStart", {
            you: p.index,
            players: g.players.map(q => ({ name: q.name, color: q.color })),
            settings: g.settings,
            tier: g.tier,
            mult: g.mult,
            cardsPerBatch: g.h,
            drawTime: DRAW_TIME,
            guessTime: GUESS_TIME,
            countdown: COUNTDOWN_TIME
        });
    });
    broadcastLobby();
    later(g, COUNTDOWN_TIME, () => startBatch(g, 0));
}

// Schedule a callback that is cancelled when the phase changes
function later(g, ms, fn) {
    const id = g.phaseId;
    const t = setTimeout(() => {
        if (!g.over && g.phaseId === id) fn();
    }, ms);
    g.timers.push(t);
}
function setPhase(g, phase, duration) {
    g.timers.forEach(clearTimeout);
    g.timers = [];
    g.phaseId++;
    g.phase = phase;
    g.phaseStart = Date.now();
    g.players.forEach(p =>
        sendTo(p.name, "phase", { phase, duration, batch: g.batch })
    );
}

function batchCards(g, p) {
    const first = g.batch * g.h;
    return p.cards.slice(first, first + g.h).map((c, i) => ({ card: first + i, word: c.word }));
}
function sendCheatData(g, p) {
    const other = g.players[1 - p.index];
    sendTo(p.name, "cheatData", { myWords: batchCards(g, p), oppWords: batchCards(g, other) });
}

function startBatch(g, b) {
    g.batch = b;
    g.players.forEach(p => {
        p.done = false;
        p.locks = {};
        sendTo(p.name, "batchStart", { batch: b, firstCard: b * g.h, cardsPerBatch: g.h });
    });
    g.players.forEach(p => p.cheat && sendCheatData(g, p));
    startFlash(g);
}

function startFlash(g) {
    const step = g.settings.flash * 1000;
    setPhase(g, "flash", g.h * step);
    let i = 0;
    const flashNext = () => {
        if (i >= g.h) return startDraw(g);
        const card = g.batch * g.h + i;
        g.players.forEach(p => {
            const w = p.cards[card];
            // Only the player's OWN word is ever sent to them
            sendTo(p.name, "flash", { index: i, card, word: w.word, category: w.category, duration: step, total: g.h });
        });
        i++;
        later(g, step, flashNext);
    };
    flashNext();
}

function startDraw(g) {
    setPhase(g, "draw", DRAW_TIME);
    later(g, DRAW_TIME, () => startGuess(g));
}

function startGuess(g) {
    setPhase(g, "guess", GUESS_TIME);
    later(g, GUESS_TIME, () => endBatch(g));
}

function endBatch(g) {
    if (g.batch === 0) {
        setPhase(g, "interlude", INTERLUDE_TIME);
        later(g, INTERLUDE_TIME, () => startBatch(g, 1));
    } else {
        endGame(g, -1);
    }
}

function sendScores(g) {
    const data = {
        scores: g.players.map(p => p.score),
        items: g.players.map(p => ({ ink: p.items.ink, bird: p.items.bird }))
    };
    g.players.forEach(p => sendTo(p.name, "scores", data));
}

function allGuessed(g, guesser, painter) {
    const first = g.batch * g.h;
    for (let i = first; i < first + g.h; i++) if (!painter.cards[i].guessed) return false;
    return true;
}

function handleGuess(g, guesser, painter, card, text) {
    const first = g.batch * g.h;
    if (!Number.isInteger(card) || card < first || card >= first + g.h) return;
    const c = painter.cards[card];
    if (c.guessed) return;
    const now = Date.now();
    if (guesser.locks[card] && guesser.locks[card] > now) {
        return sendTo(guesser.name, "guessResult", { card, correct: false, locked: true, lock: guesser.locks[card] - now });
    }
    const raw = String(text || "").trim().slice(0, 30);
    if (!norm(raw)) return;

    guesser.attempts++;
    const t = Math.round((now - g.phaseStart) / 100) / 10;
    const correct = norm(raw) === norm(c.word);
    c.guesses.push({ text: raw, correct, t });

    if (correct) {
        c.guessed = true;
        c.guessTime = t;
        guesser.correct++;
        guesser.guessTimes.push(t);
        // The guesser earns more than the painter, so the better guesser wins
        const pts = Math.round(POINTS_PER_GUESS * g.mult);
        const paintPts = Math.round(POINTS_PER_DRAWING * g.mult);
        guesser.score += pts;
        painter.score += paintPts;

        // 50% chance of an item (Ink Bottle or Red Bird)
        let item = null;
        const held = guesser.items.ink + guesser.items.bird;
        if (held < MAX_ITEMS && Math.random() < ITEM_CHANCE) {
            item = Math.random() < 0.5 ? "ink" : "bird";
            guesser.items[item]++;
            guesser.itemsEarned++;
        }
        sendTo(guesser.name, "guessResult", { card, correct: true, text: raw, word: c.word, t, item, points: pts });
        sendTo(painter.name, "oppGuess", { card, correct: true, text: raw, points: paintPts });
        sendScores(g);

        // The guess phase ends early when everything is guessed
        // (or when a player in cheat mode has guessed all of their cards)
        const [p0, p1] = g.players;
        const done0 = allGuessed(g, p0, p1);
        const done1 = allGuessed(g, p1, p0);
        if ((done0 && done1) || (p0.cheat && done0) || (p1.cheat && done1)) {
            const id = g.phaseId;
            setTimeout(() => {
                if (!g.over && g.phaseId === id) endBatch(g);
            }, 900);
        }
    } else {
        guesser.locks[card] = now + WRONG_LOCK;
        sendTo(guesser.name, "guessResult", { card, correct: false, text: raw, lock: WRONG_LOCK });
        sendTo(painter.name, "oppGuess", { card, correct: false, text: raw });
    }
}

function endGame(g, forfeitIndex) {
    if (g.over) return;
    g.timers.forEach(clearTimeout);
    g.timers = [];
    g.phaseId++;
    g.over = true;
    g.phase = "over";

    // Leftover items are worth points
    const itemPts = Math.round(POINTS_PER_ITEM * g.mult);
    g.players.forEach(p => {
        p.leftover = p.items.ink + p.items.bird;
        p.leftoverPoints = p.leftover * itemPts;
        p.score += p.leftoverPoints;
    });

    const [p0, p1] = g.players;
    let winner = -1;
    if (forfeitIndex >= 0) winner = 1 - forfeitIndex;
    else if (p0.score !== p1.score) winner = p0.score > p1.score ? 0 : 1;
    else if (p0.correct !== p1.correct) winner = p0.correct > p1.correct ? 0 : 1;

    const cheated = p0.cheatUsed || p1.cheatUsed;
    const totalCards = g.settings.cards;

    // Save stats (cheated games are not counted)
    if (!cheated && forfeitIndex < 0) {
        const users = readUsers();
        g.players.forEach(p => {
            const u = users[p.name];
            if (!u) return;
            u.stats = u.stats || emptyStats();
            u.stats.games++;
            if (winner === p.index) u.stats.wins++;
            u.stats.bestScore = Math.max(u.stats.bestScore, p.score);
            u.stats.correct += p.correct;
            u.stats.attempts += p.attempts;
        });
        writeUsers(users);
    }

    const board = buildLeaderboard();
    const players = g.players.map(p => {
        const other = g.players[1 - p.index];
        const ownGuessed = p.cards.filter(c => c.guessed).length;
        const avg = p.guessTimes.length ? p.guessTimes.reduce((a, b) => a + b, 0) / p.guessTimes.length : null;
        const mine = board.find(r => r.username === p.name) || null;
        return {
            name: p.name,
            color: p.color,
            score: p.score,
            correct: p.correct,
            oppCards: totalCards,
            ownGuessed,
            attempts: p.attempts,
            accuracy: p.attempts ? Math.round((p.correct / p.attempts) * 100) : 0,
            avgTime: avg === null ? null : Math.round(avg * 10) / 10,
            fastest: p.guessTimes.length ? Math.min(...p.guessTimes) : null,
            itemsEarned: p.itemsEarned,
            itemsUsed: p.itemsUsed,
            leftover: p.leftover,
            leftoverPoints: p.leftoverPoints,
            cheatUsed: p.cheatUsed,
            rank: mine,
            cards: p.cards.map(c => ({ word: c.word, category: c.category, guessed: c.guessed, guessTime: c.guessTime, guesses: c.guesses }))
        };
    });

    const result = {
        winner,
        forfeit: forfeitIndex >= 0,
        settings: g.settings,
        tier: g.tier,
        mult: g.mult,
        cardsPerBatch: g.h,
        cheated,
        players,
        leaderboard: board.slice(0, 10)
    };
    g.players.forEach(p => {
        if (p.index !== forfeitIndex) sendTo(p.name, "gameOver", result);
    });
    broadcastLobby();
}

httpServer.listen(PORT, () => {
    if (!fs.existsSync(USERS_FILE)) writeUsers({});
    console.log(`Flash Sketch server running at http://localhost:${PORT}`);
});
