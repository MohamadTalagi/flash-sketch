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
const LAST_CHANCE = 10000;    // after one player presses "Done Guessing", the other gets this long
const ITEM_CHANCE = 0.5;      // chance of an item per correct guess
const MAX_ITEMS = 5;          // items held at once
// Every item helps the player who uses it:
//   note - Sticky Note (while drawing): sticks the word on your own card, so you draw it better
//   bird - Red Bird (while drawing): steals letters of the opponent's word as a clue for guessing it
//   ink  - Ink Bottle (while guessing): splats the opponent's screen to slow down their guessing
const ITEM_TYPES = ["note", "bird", "ink"];
const STARTING_ITEMS = 1;     // of each type at the start of a game
const BIRD_SHARE = 1 / 3;     // a Red Bird steals about a third of a word's letters (never all of them)

// Character looks: 6 skin tones and 14 outfit colours (null outfit = your team colour)
const SKIN_TONES = 6;
const OUTFITS = ["red", "orange", "yellow", "green", "teal", "cerulean", "blue", "indigo",
    "purple", "magenta", "brown", "white", "grey", "black"];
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
    return { games: 0, wins: 0, quits: 0, bestScore: 0, correct: 0, attempts: 0 };
}
// Older accounts were saved before some fields existed (e.g. quits)
function statsOf(user) {
    return Object.assign(emptyStats(), user.stats);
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

// A saved character look, or null if it is not valid
function validLook(l) {
    if (!l) return null;
    const skin = parseInt(l.skin, 10);
    if (!Number.isInteger(skin) || skin < 0 || skin >= SKIN_TONES) return null;
    if (l.outfit === null || l.outfit === undefined || l.outfit === "team") return { skin, outfit: null };
    return OUTFITS.includes(l.outfit) ? { skin, outfit: l.outfit } : null;
}
function lookOf(name) {
    const u = name ? readUsers()[name] : null;
    return (u && validLook(u.look)) || { skin: 1, outfit: null };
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
    res.json({ status: "success", user: { username, look: lookOf(username) } });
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
    res.json({ status: "success", user: { username: name, look: lookOf(name) } });
});

// Check the browser's login session
app.get("/validate", (req, res) => {
    if (!req.session.user) return res.json({ status: "error", error: "Not signed in." });
    const username = req.session.user.username;
    res.json({ status: "success", user: { username, look: lookOf(username) } });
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
        const s = statsOf(users[name]);
        if (s.games > 0) {
            rows.push({
                username: name,
                bestScore: s.bestScore,
                games: s.games,
                wins: s.wins,
                quits: s.quits,
                accuracy: s.attempts ? Math.round((s.correct / s.attempts) * 100) : 0
            });
        }
    }
    // Best score first; ties: accuracy, then wins, then fewer quits
    rows.sort((a, b) => b.bestScore - a.bestScore || b.accuracy - a.accuracy || b.wins - a.wins || a.quits - b.quits);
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
        ready: r.ready,
        looks: { host: lookOf(r.host), guest: r.guest ? lookOf(r.guest) : null }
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
        // Leaving in the middle of a game (Quit button, closing the tab, signing out) = forfeit
        endGame(r.game, r.game.players.findIndex(p => p.name === name), reason || "left");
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
        if (ownCardInBatch(g, d.card)) me(g).active = d.card;   // the card a Red Bird steals from while drawing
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
        if (!g || !d || g.phase !== "guess" || me(g).guessDone) return;
        handleGuess(g, me(g), opp(g), d.card, d.text);
    });

    socket.on("doneGuessing", () => {
        const g = myGame();
        if (g) doneGuessing(g, me(g));
    });

    // Items. Both players get told at the same moment, so the animations on the two screens line up.
    socket.on("useItem", d => {
        const g = myGame();
        if (!g || !d || !ITEM_TYPES.includes(d.type)) return;
        const p = me(g), o = opp(g), type = d.type;
        if (p.items[type] <= 0) return;
        const drawing = g.phase === "flash" || g.phase === "draw";
        let mine, theirs;   // what the user and the opponent are told
        if (type === "note") {
            if (!drawing) return socket.emit("notice", "Sticky Notes are used while drawing.");
            // the word flashing right now, or (while drawing) the card you are working on
            const card = g.phase === "flash" ? g.flashCard : (ownCardInBatch(g, d.card) ? d.card : p.active);
            if (p.notes[card]) return socket.emit("notice", "That card already has a Sticky Note.");
            p.notes[card] = true;
            mine = { card, word: p.cards[card].word };
            theirs = { card };                       // the opponent sees a note, not the word
        } else if (type === "bird") {
            if (!drawing) return socket.emit("notice", "Red Birds are sent while drawing.");
            const stolen = stealLetters(g, p, o);
            if (!stolen) return socket.emit("notice", "There are no letters left to steal.");
            mine = stolen;
            theirs = { card: stolen.card, steal: stolen.steal };
        } else {
            if (g.phase !== "guess") return socket.emit("notice", "Ink Bottles are thrown while guessing.");
            mine = {};
            theirs = {};
        }
        p.items[type]--;
        p.itemsUsed++;
        socket.emit("itemThrown", Object.assign({ type }, mine));
        sendTo(o.name, "itemHit", Object.assign({ type }, theirs));
        sendScores(g);
    });

    // Character customisation (from the lobby)
    socket.on("setLook", (l, ack) => {
        const look = validLook(l);
        const users = readUsers();
        if (!look || !users[name]) return typeof ack === "function" && ack({ status: "error" });
        users[name].look = look;
        writeUsers(users);
        const r = rooms.get(userRoom.get(name));
        if (r && !r.game) sendRoom(r);              // the other player sees the new look in the waiting room
        if (typeof ack === "function") ack({ status: "success", look });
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

    // Quit button during a game: counts as a loss (see endGame)
    socket.on("quitGame", ack => {
        leaveRoom(name, "quit");
        if (typeof ack === "function") ack();   // stats are saved by now
    });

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
        look: lookOf(name),                      // character skin tone and outfit colour
        items: { note: STARTING_ITEMS, bird: STARTING_ITEMS, ink: STARTING_ITEMS },
        itemsEarned: 0,                          // from correct guesses (not the starting items)
        active: 0,                               // the card this player is drawing on
        notes: {},                               // card -> true: own cards with a Sticky Note
        hints: {},                               // card -> letter positions stolen from the opponent's word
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
            players: g.players.map(q => ({ name: q.name, color: q.color, look: q.look })),
            settings: g.settings,
            tier: g.tier,
            mult: g.mult,
            cardsPerBatch: g.h,
            drawTime: DRAW_TIME,
            guessTime: GUESS_TIME,
            countdown: COUNTDOWN_TIME
        });
    });
    sendScores(g); // shows the starting items straight away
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
        p.active = b * g.h;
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
        g.flashCard = card;   // both players see word i of their own batch at the same time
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

// The guess stage ends because of what the players do; the timer is only a safety cap:
//   - a player guesses all of the opponent's cards (a sweep): ends at once for both
//   - a player presses "Done Guessing": the other player gets a 10 second last chance
//   - both players are done: ends at once
function startGuess(g) {
    g.players.forEach(p => { p.guessDone = false; });
    g.lastChance = 0;
    setPhase(g, "guess", GUESS_TIME);
    later(g, GUESS_TIME, () => endBatch(g));
}
function finishGuessing(g, delay) {
    if (g.ending === g.phaseId) return;        // already on its way out
    g.ending = g.phaseId;
    later(g, delay, () => endBatch(g));
}
function doneGuessing(g, p) {
    if (g.phase !== "guess" || p.guessDone) return;
    p.guessDone = true;
    const other = g.players[1 - p.index];
    if (other.guessDone) {
        g.players.forEach(q => sendTo(q.name, "guessDone", { player: p.index, lastChance: 0 }));
        return finishGuessing(g, 400);
    }
    // a last chance for the other player, unless less than that is left anyway
    const left = GUESS_TIME - (Date.now() - g.phaseStart);
    const ms = Math.max(0, Math.min(LAST_CHANCE, left));
    g.players.forEach(q => sendTo(q.name, "guessDone", { player: p.index, lastChance: ms }));
    if (ms < left) later(g, ms, () => endBatch(g));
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
        items: g.players.map(p => Object.assign({}, p.items))
    };
    g.players.forEach(p => sendTo(p.name, "scores", data));
}
const itemsHeld = p => ITEM_TYPES.reduce((n, t) => n + p.items[t], 0);

// Red Bird: reveal some letters of the victim's current word to the thief, never the whole word.
// Tries the victim's current card first (the word flashing now, or the card they are drawing),
// then the rest of the batch. Returns null when every card is already down to one hidden letter.
function stealLetters(g, thief, victim) {
    const first = g.batch * g.h;
    const current = g.phase === "flash" ? g.flashCard : victim.active;
    const order = [current];
    for (let c = first; c < first + g.h; c++) if (c !== current) order.push(c);
    for (const card of order) {
        const word = victim.cards[card].word;
        const letters = [];
        for (let i = 0; i < word.length; i++) if (/[a-z]/i.test(word[i])) letters.push(i);
        const known = thief.hints[card] || [];
        const room = letters.length - 1 - known.length;            // keep at least one letter hidden
        if (room <= 0) continue;
        const want = Math.min(room, Math.max(1, Math.ceil(letters.length * BIRD_SHARE)));
        const free = letters.filter(i => !known.includes(i));
        for (let i = free.length - 1; i > 0; i--) {                // shuffle, then take the first few
            const j = Math.floor(Math.random() * (i + 1));
            [free[i], free[j]] = [free[j], free[i]];
        }
        const picked = free.slice(0, want).sort((a, b) => a - b);
        thief.hints[card] = known.concat(picked).sort((a, b) => a - b);
        const pattern = [...word].map((ch, i) => (/[a-z]/i.test(ch) && !thief.hints[card].includes(i) ? "_" : ch)).join("");
        return { card, steal: picked.map(i => ({ i, ch: word[i] })), pattern };
    }
    return null;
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
        if (itemsHeld(guesser) < MAX_ITEMS && Math.random() < ITEM_CHANCE) {
            item = ITEM_TYPES[Math.floor(Math.random() * ITEM_TYPES.length)];
            guesser.items[item]++;
            guesser.itemsEarned++;
        }
        sendTo(guesser.name, "guessResult", { card, correct: true, text: raw, word: c.word, t, item, points: pts });
        sendTo(painter.name, "oppGuess", { card, correct: true, text: raw, points: paintPts });
        sendScores(g);

        // A sweep: guessing all of the opponent's cards ends the guess stage for both players at once
        // (after a moment, so the last card can flip). In batch 2 that ends the game.
        if (allGuessed(g, guesser, painter)) {
            g.players.forEach(q => sendTo(q.name, "sweep", { player: guesser.index }));
            finishGuessing(g, 900);
        }
    } else {
        guesser.locks[card] = now + WRONG_LOCK;
        sendTo(guesser.name, "guessResult", { card, correct: false, text: raw, lock: WRONG_LOCK });
        sendTo(painter.name, "oppGuess", { card, correct: false, text: raw });
    }
}

function endGame(g, forfeitIndex, forfeitReason) {
    if (g.over) return;
    g.timers.forEach(clearTimeout);
    g.timers = [];
    g.phaseId++;
    g.over = true;
    g.phase = "over";

    // Leftover items are worth points (not for a player who quit)
    const itemPts = Math.round(POINTS_PER_ITEM * g.mult);
    g.players.forEach(p => {
        p.quit = p.index === forfeitIndex;
        p.leftover = itemsHeld(p);
        p.leftoverPoints = p.quit ? 0 : p.leftover * itemPts;
        p.score += p.leftoverPoints;
    });

    const [p0, p1] = g.players;
    let winner = -1;
    if (forfeitIndex >= 0) winner = 1 - forfeitIndex;
    else if (p0.score !== p1.score) winner = p0.score > p1.score ? 0 : 1;
    else if (p0.correct !== p1.correct) winner = p0.correct > p1.correct ? 0 : 1;

    const cheated = p0.cheatUsed || p1.cheatUsed;
    const forfeit = forfeitIndex >= 0;
    const totalCards = g.settings.cards;

    // Save stats:
    // - a finished game counts for both players, unless cheat mode was used
    // - quitting always counts against the quitter (a game played and lost, plus a quit),
    //   so cheat mode can't be used to dodge it; their best score is not updated
    // - the player who stayed gets the win, unless cheat mode was used
    const users = readUsers();
    let changed = false;
    g.players.forEach(p => {
        const u = users[p.name];
        const quitter = forfeit && p.index === forfeitIndex;
        if (!u || (cheated && !quitter)) return;
        u.stats = statsOf(u);
        u.stats.games++;
        if (quitter) {
            u.stats.quits++;
        } else {
            if (winner === p.index) u.stats.wins++;
            u.stats.bestScore = Math.max(u.stats.bestScore, p.score);
        }
        if (!cheated) {
            u.stats.correct += p.correct;
            u.stats.attempts += p.attempts;
        }
        changed = true;
    });
    if (changed) writeUsers(users);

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
            quit: p.quit,
            look: p.look,
            cheatUsed: p.cheatUsed,
            rank: mine,
            cards: p.cards.map(c => ({ word: c.word, category: c.category, guessed: c.guessed, guessTime: c.guessTime, guesses: c.guesses }))
        };
    });

    const result = {
        winner,
        forfeit,
        forfeitReason: forfeit ? forfeitReason : null,   // "quit", "disconnected" or "left"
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
