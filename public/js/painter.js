// ============================================================
//  Painter characters - one per player, standing in each player's
//  score box and drawn on the FX canvas. Each reaction has its own
//  sprite (assets/img/painter/painter_<colour>_<pose>.svg):
//    idle, draw1/draw2 (drawing), think (guess phase),
//    throw1/throw2 (throwing an item), splat (hit by ink),
//    duck (Red Bird), cheer (correct guess), sad (wrong guess),
//    win / lose (game over page)
// ============================================================
const Painter = (function () {
    const POSES = ["idle", "draw1", "draw2", "think", "throw1", "throw2", "splat", "duck", "cheer", "sad", "win", "lose"];
    const W = 86, H = 100;           // drawn size on the stage
    const img = {};

    const src = (color, pose) => `assets/img/painter/painter_${color}_${pose}.svg`;
    ["orange", "purple"].forEach(color => POSES.forEach(pose => {
        const i = new Image();
        i.src = src(color, pose);
        img[color + "_" + pose] = i;
    }));

    // side "me" = left score box, facing right; side "opp" = right score box, mirrored
    function P(color, side) {
        this.color = color;
        this.side = side;
        this.base = "idle";          // continuous state (idle / draw / think)
        this.timed = null;           // short reaction that overrides the base state
        this.start = 0;
        this.dur = 0;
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

        const sprite = img[this.color + "_" + pose];
        if (!sprite || !sprite.complete) return;
        ctx.save();
        ctx.translate(b.x + b.w / 2 + (this.side === "me" ? dx : -dx), b.y + b.h + dy);
        ctx.scale(this.side === "me" ? sx : -sx, sy);
        ctx.drawImage(sprite, -b.w / 2, -b.h, b.w, b.h);
        ctx.restore();
    };

    const create = (color, side) => new P(color, side);

    return { create, src, POSES };
})();
