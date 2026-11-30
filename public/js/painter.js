// ============================================================
//  Painter characters - one per player, standing in each player's
//  score box and drawn on the FX canvas. Each reaction has its own
//  sprite (assets/img/painter/painter_<colour>_<pose>.svg):
//    idle, draw1/draw2 (drawing), think (guess phase),
//    throw1/throw2 (throwing an item), splat (hit by ink),
//    duck (Red Bird), cheer (correct guess), sad (wrong guess),
//    win / lose (game over page)
//  Players can customise their painter (skin tone + outfit colour):
//  the orange drawings are loaded once and recoloured on the fly.
// ============================================================
const Painter = (function () {
    const POSES = ["idle", "draw1", "draw2", "think", "throw1", "throw2", "splat", "duck", "cheer", "sad", "win", "lose"];
    const W = 86, H = 100;           // drawn size on the stage

    // 6 skin tones (index 1 is the original drawing) and 14 outfit colours
    const SKINS = ["#ffe3c8", "#ffd2a6", "#e8b384", "#c68b5e", "#94603d", "#5e3b24"];
    const OUTFITS = {
        red: "#e53935", orange: "#ff8a00", yellow: "#fdd835", green: "#43a047", teal: "#00a6a6",
        cerulean: "#2a9df4", blue: "#1e5eff", indigo: "#4b3fc4", purple: "#8b3dff", magenta: "#e6007e",
        brown: "#8d5524", white: "#f2f2f2", grey: "#9a9aa6", black: "#2e2c33"
    };

    const src = (color, pose) => `assets/img/painter/painter_${color}_${pose}.svg`;

    // ---------- recolouring ----------
    const base = {};                 // pose -> SVG text of the orange drawing
    const ready = Promise.all(POSES.map(pose =>
        fetch(src("orange", pose)).then(r => r.text()).then(t => { base[pose] = t; }))).catch(() => {});

    const hex = n => n.toString(16).padStart(2, "0");
    const mix = function (a, b, k) {             // blend colour a towards colour b by k (0..1)
        const p = c => [1, 3, 5].map(i => parseInt(c.substr(i, 2), 16));
        const x = p(a), y = p(b);
        return "#" + x.map((v, i) => hex(Math.round(v + (y[i] - v) * k))).join("");
    };
    const lookColours = function (look, team) {
        const skin = SKINS[look && Number.isInteger(look.skin) ? look.skin : 1] || SKINS[1];
        const main = OUTFITS[look && look.outfit] || OUTFITS[team] || OUTFITS.orange;
        return { skin, main };
    };

    // URL of one pose in a player's colours (team = "orange" / "purple", used when the outfit is "team colour")
    const urls = {};
    const url = function (look, team, pose) {
        const { skin, main } = lookColours(look, team);
        const key = skin + main + pose;
        if (urls[key]) return urls[key];
        if (!base[pose]) return src(team === "purple" ? "purple" : "orange", pose);   // drawings not loaded yet
        const swap = { "#ff8a00": main, "#c96a00": mix(main, "#000000", 0.28), "#ffb347": mix(main, "#ffffff", 0.35), "#ffd2a6": skin };
        const svg = base[pose].replace(/#(ff8a00|c96a00|ffb347|ffd2a6)\b/gi, m => swap[m.toLowerCase()]);
        return (urls[key] = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg));
    };
    const images = {};
    const image = function (look, team, pose) {
        const u = url(look, team, pose);
        if (!images[u]) { const i = new Image(); i.src = u; images[u] = i; }
        return images[u];
    };

    // side "me" = left score box, facing right; side "opp" = right score box, mirrored
    function P(color, side, look) {
        this.color = color;
        this.side = side;
        this.look = look || null;
        this.base = "idle";          // continuous state (idle / draw / think)
        this.timed = null;           // short reaction that overrides the base state
        this.start = 0;
        this.dur = 0;
        POSES.forEach(pose => image(this.look, this.color, pose));   // start loading every pose
    }

    // Play a reaction for `ms` milliseconds
    P.prototype.trigger = function (state, ms) {
        this.timed = state;
        this.start = performance.now();
        this.dur = ms;
    };

    P.prototype.state = function (now) {
        if (this.timed && now - this.start < this.dur) return this.timed;
        this.timed = null;
        return this.base;
    };

    // Where the painter stands, in stage coordinates
    P.prototype.box = function () {
        const r = FX.rectOf(document.getElementById(this.side === "me" ? "pbox-me" : "pbox-opp"));
        if (!r) return null;
        const x = this.side === "me" ? r.x + r.w - W - 6 : r.x + 6;
        return { x, y: r.y + r.h - H + 1, w: W, h: H };
    };

    // Position of the throwing hand (items are launched from here)
    P.prototype.hand = function () {
        const b = this.box();
        if (!b) return { x: 640, y: 60 };
        return { x: this.side === "me" ? b.x + b.w * 0.92 : b.x + b.w * 0.08, y: b.y + b.h * 0.46 };
    };

    P.prototype.draw = function (ctx, time) {
        const b = this.box();
        if (!b) return;
        const now = performance.now();
        const st = this.state(now);
        const t = now - this.start;
        let pose = st, dx = 0, dy = 0, sx = 1, sy = 1;

        switch (st) {
            case "idle":
                dy = Math.sin(time / 320) * 1.5;
                break;
            case "draw":
                pose = Math.floor(time / 170) % 2 ? "draw1" : "draw2";
                break;
            case "think":
                dy = Math.sin(time / 500) * 1.2;
                break;
            case "throw":
                pose = t < this.dur * 0.4 ? "throw1" : "throw2";
                dx = pose === "throw2" ? 5 : -3;
                break;
            case "splat":
                dx = Math.sin(time / 28) * (t < 600 ? 2.5 : 0.6);
                break;
            case "duck":
                dy = 2;
                break;
            case "cheer": {
                const hop = Math.abs(Math.sin(t / 150));
                dy = -hop * 12;
                if (hop < 0.25) { sx = 1.06; sy = 0.94; }   // squash when landing
                break;
            }
            case "sad":
                dx = Math.sin(time / 400);
                break;
        }

        const sprite = image(this.look, this.color, pose);
        if (!sprite.complete || !sprite.naturalWidth) return;
        ctx.save();
        ctx.translate(b.x + b.w / 2 + (this.side === "me" ? dx : -dx), b.y + b.h + dy);
        ctx.scale(this.side === "me" ? sx : -sx, sy);
        ctx.drawImage(sprite, -b.w / 2, -b.h, b.w, b.h);
        ctx.restore();
    };

    const create = (color, side, look) => new P(color, side, look);

    return { create, src, url, POSES, SKINS, OUTFITS, ready };
})();
