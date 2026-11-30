// ============================================================
//  FX layer: one canvas over the whole game stage that draws the
//  animated sprites (brush cursors, ink bottles, splats, red birds
//  stealing letters, sticky notes, floating text, paint particles).
// ============================================================
const FX = (function () {
    let canvas = null, ctx = null, stage = null;
    let entities = [];
    let persistent = null;      // callback drawn every frame (player cursors)
    let lastTime = 0;

    // ---------- sprites ----------
    const img = {};
    const load = (name, src) => { const i = new Image(); i.src = src; img[name] = i; };
    load("birdUp", "assets/img/bird_up.svg");
    load("birdMid", "assets/img/bird_mid.svg");
    load("birdDown", "assets/img/bird_down.svg");
    load("bottle", "assets/img/ink_bottle.svg");
    load("note", "assets/img/sticky_note.svg");
    load("brushOrange", "assets/img/brush_orange.svg");
    load("brushPurple", "assets/img/brush_purple.svg");

    const COLORS = { orange: "#ff8a00", purple: "#8b3dff" };

    // Position of an element in stage coordinates (the stage is scaled to fit the window)
    const rectOf = function (el) {
        if (!el || !stage) return null;
        const r = el.getBoundingClientRect();
        const s = stage.getBoundingClientRect();
        if (!r.width) return null;
        const k = s.width / 1280;
        return { x: (r.left - s.left) / k, y: (r.top - s.top) / k, w: r.width / k, h: r.height / k };
    };
    const centerOf = function (el) {
        const r = rectOf(el);
        return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : { x: 640, y: 360 };
    };

    const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

    // Red Bird flapping cycle: up, mid, down, mid
    const birdFrame = age => [img.birdUp, img.birdMid, img.birdDown, img.birdMid][Math.floor(age / 85) % 4];

    // ---------- entities ----------
    // Text that floats up and fades out
    function FloatText(x, y, text, color, size) {
        this.x = x; this.y = y; this.text = text; this.color = color; this.size = size || 26;
        this.age = 0; this.life = 1300;
    }
    FloatText.prototype.update = function (dt) { this.age += dt; this.y -= dt * 0.035; return this.age < this.life; };
    FloatText.prototype.draw = function (c) {
        c.globalAlpha = Math.max(0, 1 - this.age / this.life);
        c.font = `700 ${this.size}px Fredoka, Arial, sans-serif`;
        c.textAlign = "center";
        c.lineWidth = 5;
        c.strokeStyle = "#1b1030";
        c.strokeText(this.text, this.x, this.y);
        c.fillStyle = this.color;
        c.fillText(this.text, this.x, this.y);
        c.globalAlpha = 1;
    };

    // Small paint drops left behind by a moving brush
    function Drop(x, y, color) {
        this.x = x; this.y = y; this.color = color;
        this.vx = (Math.random() - 0.5) * 0.06; this.vy = Math.random() * 0.05 + 0.02;
        this.r = Math.random() * 3 + 2; this.age = 0; this.life = 500;
    }
    Drop.prototype.update = function (dt) { this.age += dt; this.x += this.vx * dt; this.y += this.vy * dt; return this.age < this.life; };
    Drop.prototype.draw = function (c) {
        c.globalAlpha = 0.8 * (1 - this.age / this.life);
        c.fillStyle = this.color;
        c.beginPath(); c.arc(this.x, this.y, this.r, 0, Math.PI * 2); c.fill();
        c.globalAlpha = 1;
    };

    // An expanding ring (small impact effect)
    function Ring(x, y, color) { this.x = x; this.y = y; this.color = color; this.age = 0; this.life = 500; }
    Ring.prototype.update = function (dt) { this.age += dt; return this.age < this.life; };
    Ring.prototype.draw = function (c) {
        const t = this.age / this.life;
        c.globalAlpha = 1 - t;
        c.strokeStyle = this.color; c.lineWidth = 6 * (1 - t) + 1;
        c.beginPath(); c.arc(this.x, this.y, 10 + t * 60, 0, Math.PI * 2); c.stroke();
        c.globalAlpha = 1;
    };

    // A spinning ink bottle (or flying bird) travelling along an arc
    function Projectile(type, from, to, dur, onArrive) {
        this.type = type; this.from = from; this.to = to; this.dur = dur; this.onArrive = onArrive;
        this.age = 0;
    }
    Projectile.prototype.update = function (dt) {
        this.age += dt;
        if (this.age >= this.dur) { if (this.onArrive) this.onArrive(); return false; }
        return true;
    };
    Projectile.prototype.draw = function (c) {
        const t = ease(Math.min(1, this.age / this.dur));
        const x = this.from.x + (this.to.x - this.from.x) * t;
        const y = this.from.y + (this.to.y - this.from.y) * t - Math.sin(Math.PI * t) * 120;
        c.save();
        c.translate(x, y);
        if (this.type === "ink") {
            c.rotate(this.age / 70);
            c.drawImage(img.bottle, -26, -32, 52, 65);
        } else {
            if (this.to.x < this.from.x) c.scale(-1, 1);
            c.drawImage(birdFrame(this.age), -63, -45, 126, 90);
        }
        c.restore();
    };

    // An ink splat on a card: irregular blob with drips; lasts `life` ms
    function Splat(rect, cx, cy, life, share) {
        this.rect = rect; this.cx = cx; this.cy = cy; this.life = life; this.age = 0; this.clean = 0;
        const R = Math.sqrt((rect.w * rect.h * (share || 1 / 3)) / Math.PI); // part of the card (a third by default)
        this.pts = [];
        const n = 22;
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            const r = R * (0.78 + Math.random() * 0.4) * (i % 2 ? 1 : 1.08);
            this.pts.push([Math.cos(a) * r, Math.sin(a) * r]);
        }
        this.drips = [];
        for (let i = 0; i < 5; i++) {
            this.drips.push({ x: (Math.random() - 0.5) * R * 1.4, w: 8 + Math.random() * 12, len: 40 + Math.random() * 90, sp: 0.03 + Math.random() * 0.05 });
        }
        this.dots = [];
        for (let i = 0; i < 10; i++) {
            const a = Math.random() * Math.PI * 2, d = R * (1.05 + Math.random() * 0.5);
            this.dots.push([Math.cos(a) * d, Math.sin(a) * d, 4 + Math.random() * 10]);
        }
        this.R = R;
    }
    Splat.prototype.update = function (dt) { this.age += dt; return this.age < this.life && this.clean < 1; };
    Splat.prototype.draw = function (c) {
        const grow = Math.min(1, this.age / 120);
        const fade = this.age > this.life - 400 ? (this.life - this.age) / 400 : 1;
        c.save();
        c.beginPath(); c.rect(this.rect.x, this.rect.y, this.rect.w, this.rect.h); c.clip();
        c.translate(this.cx, this.cy);
        c.globalAlpha = Math.max(0, fade * (1 - this.clean));
        c.fillStyle = "#141029";
        c.scale(grow, grow);
        c.beginPath();
        this.pts.forEach((p, i) => {
            const q = this.pts[(i + 1) % this.pts.length];
            const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
            if (i === 0) c.moveTo(mx, my);
            c.quadraticCurveTo(q[0], q[1], (q[0] + this.pts[(i + 2) % this.pts.length][0]) / 2, (q[1] + this.pts[(i + 2) % this.pts.length][1]) / 2);
        });
        c.closePath(); c.fill();
        this.dots.forEach(d => { c.beginPath(); c.arc(d[0], d[1], d[2], 0, Math.PI * 2); c.fill(); });
        this.drips.forEach(d => {
            const len = Math.min(d.len, this.age * d.sp);
            c.fillRect(d.x - d.w / 2, this.R * 0.5, d.w, len + this.R * 0.3);
            c.beginPath(); c.arc(d.x, this.R * 0.8 + len, d.w / 2 + 2, 0, Math.PI * 2); c.fill();
        });
        // shine
        c.fillStyle = "rgba(255,255,255,.18)";
        c.beginPath(); c.ellipse(-this.R * 0.35, -this.R * 0.35, this.R * 0.25, this.R * 0.12, -0.6, 0, Math.PI * 2); c.fill();
        c.restore();
    };

    // A loose feather that drifts down and fades
    function Feather(x, y) {
        this.x = x; this.y = y; this.age = 0; this.life = 1300;
        this.vx = (Math.random() - 0.5) * 0.08; this.vy = 0.03 + Math.random() * 0.03;
        this.rot = Math.random() * Math.PI; this.spin = (Math.random() - 0.5) * 0.008;
    }
    Feather.prototype.update = function (dt) {
        this.age += dt; this.x += this.vx * dt + Math.sin(this.age / 160) * 0.4; this.y += this.vy * dt; this.rot += this.spin * dt;
        return this.age < this.life;
    };
    Feather.prototype.draw = function (c) {
        c.save();
        c.globalAlpha = Math.max(0, 1 - this.age / this.life);
        c.translate(this.x, this.y); c.rotate(this.rot);
        c.fillStyle = "#e8283f"; c.strokeStyle = "#1b1030"; c.lineWidth = 1.5;
        c.beginPath(); c.ellipse(0, 0, 9, 3.5, 0, 0, Math.PI * 2); c.fill(); c.stroke();
        c.beginPath(); c.moveTo(-11, 0); c.lineTo(8, 0); c.strokeStyle = "#7d0b1f"; c.stroke();
        c.restore();
    };

    // A letter tile carried by the Red Bird
    const drawTile = function (c, ch, x, y, scale) {
        c.save();
        c.translate(x, y);
        c.scale(scale, scale);
        c.fillStyle = "#fff6d6"; c.strokeStyle = "#1b1030"; c.lineWidth = 2.5;
        c.beginPath(); c.roundRect(-14, -17, 28, 34, 7); c.fill(); c.stroke();
        c.font = "700 22px Fredoka, Arial, sans-serif";
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillStyle = "#c3102c";
        c.fillText(ch.toUpperCase(), 0, 1);
        c.restore();
    };

    // The Red Bird steals letters. Both screens play the same timeline (out, grab, back), so the
    // thief watches it fly to the opponent and come back with the letters while the victim watches
    // it swoop in, pluck the letters off their own word and fly away with them.
    //   o.from: start point, o.grab: where it picks the letters up, o.dest(): where it takes them,
    //   o.letters: [{ ch, x, y }] where each letter starts, o.onGrab / o.onArrive: callbacks
    const BIRD_OUT = 650, BIRD_GRAB = 700, BIRD_BACK = 750;
    function BirdSteal(o) {
        Object.assign(this, o);
        this.age = 0;
        this.grabbed = false;
    }
    BirdSteal.prototype.update = function (dt) {
        this.age += dt;
        if (!this.grabbed && this.age >= BIRD_OUT) {
            this.grabbed = true;
            for (let i = 0; i < 6; i++) entities.push(new Feather(this.grab.x + (Math.random() - 0.5) * 70, this.grab.y + (Math.random() - 0.5) * 30));
            if (this.onGrab) this.onGrab();
        }
        if (this.age >= BIRD_OUT + BIRD_GRAB + BIRD_BACK) {
            if (this.onArrive) this.onArrive();
            return false;
        }
        return true;
    };
    BirdSteal.prototype.pos = function () {
        const a = this.age, g = this.grab;
        if (a < BIRD_OUT) {                                          // flying to the letters
            const t = ease(a / BIRD_OUT);
            return { x: this.from.x + (g.x - this.from.x) * t, y: this.from.y + (g.y - this.from.y) * t - Math.sin(Math.PI * t) * 70, dir: g.x - this.from.x };
        }
        if (a < BIRD_OUT + BIRD_GRAB) {                              // hovering while it plucks them
            return { x: g.x + Math.sin(a / 90) * 5, y: g.y + Math.sin(a / 70) * 4, dir: this.lastDir || 1 };
        }
        const d = this.dest() || g;                                  // carrying them away
        const t = ease((a - BIRD_OUT - BIRD_GRAB) / BIRD_BACK);
        return { x: g.x + (d.x - g.x) * t, y: g.y + (d.y - g.y) * t - Math.sin(Math.PI * t) * 60, dir: d.x - g.x };
    };
    BirdSteal.prototype.draw = function (c) {
        const p = this.pos();
        this.lastDir = p.dir || this.lastDir;
        const n = this.letters.length;
        if (this.age >= BIRD_OUT) {
            this.letters.forEach((l, i) => {
                const slot = { x: p.x + (i - (n - 1) / 2) * 30, y: p.y + 48 + Math.sin(this.age / 120 + i) * 3 };
                const k = Math.min(1, Math.max(0, (this.age - BIRD_OUT - i * 90) / 380));
                const e = ease(k);
                const x = l.x + (slot.x - l.x) * e, y = l.y + (slot.y - l.y) * e - Math.sin(Math.PI * e) * 30;
                drawTile(c, l.ch, x, y, 0.75 + 0.25 * Math.min(1, k * 2));
            });
        }
        c.save();
        c.translate(p.x, p.y);
        if (p.dir < 0) c.scale(-1, 1);
        c.drawImage(birdFrame(this.age), -63, -45, 126, 90);
        c.restore();
    };

    // A Sticky Note flying onto a card (shows the word on your own screen, blank lines on the opponent's)
    function StickyFly(from, to, word, onArrive) {
        this.from = from; this.to = to; this.word = word; this.onArrive = onArrive;
        this.age = 0; this.dur = 560;
    }
    StickyFly.prototype.update = function (dt) {
        this.age += dt;
        if (this.age >= this.dur) { if (this.onArrive) this.onArrive(); return false; }
        return true;
    };
    StickyFly.prototype.draw = function (c) {
        const t = ease(Math.min(1, this.age / this.dur));
        const x = this.from.x + (this.to.x - this.from.x) * t;
        const y = this.from.y + (this.to.y - this.from.y) * t - Math.sin(Math.PI * t) * 90;
        c.save();
        c.translate(x, y);
        c.rotate((1 - t) * -1.6 - 0.1);
        const s = 0.7 + 0.5 * t;
        c.scale(s, s);
        c.drawImage(img.note, -32, -32, 64, 64);
        if (this.word) {
            c.font = "700 11px Fredoka, Arial, sans-serif";
            c.textAlign = "center"; c.textBaseline = "middle";
            c.fillStyle = "#3a2a00";
            c.fillText(this.word.toUpperCase(), 0, 4, 44);
        }
        c.restore();
    };

    // ---------- loop ----------
    const loop = function (time) {
        const dt = lastTime ? Math.min(50, time - lastTime) : 16;
        lastTime = time;
        if (ctx && canvas.offsetParent !== null) {
            ctx.clearRect(0, 0, 1280, 720);
            // update; entities created during an update (e.g. a splat when a bottle lands) are kept
            const current = entities;
            entities = [];
            const alive = current.filter(e => e.update(dt));
            entities = alive.concat(entities);
            if (persistent) persistent(ctx, dt, time);   // painters and cursors underneath the effects
            entities.forEach(e => e.draw(ctx));
        }
        requestAnimationFrame(loop);
    };

    const init = function () {
        canvas = document.getElementById("fx");
        stage = document.getElementById("stage");
        ctx = canvas.getContext("2d");
        requestAnimationFrame(loop);
    };

    // ---------- public helpers ----------
    const floatText = (x, y, text, color, size) => entities.push(new FloatText(x, y, text, color, size));
    const drop = (x, y, color) => entities.push(new Drop(x, y, color));
    const ring = (x, y, color) => entities.push(new Ring(x, y, color));
    const projectile = (type, from, to, dur, onArrive) => entities.push(new Projectile(type, from, to, dur, onArrive));
    const splat = (rect, life, share) => {
        const m = share ? 0.4 : 0.22;
        const cx = rect.x + rect.w * (m + Math.random() * (1 - 2 * m));
        const cy = rect.y + rect.h * (m + Math.random() * (1 - 2 * m));
        entities.push(new Splat(rect, cx, cy, life, share));
    };
    // Scrubbing over a splat wipes it off a little; returns true if there was ink there
    const wipe = function (x, y) {
        let hit = false;
        entities.forEach(e => {
            const r = e.rect;
            if (e instanceof Splat && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) { e.clean += 0.03; hit = true; }
        });
        if (hit && Math.random() < 0.5) entities.push(new Drop(x, y, "#141029"));
        return hit;
    };
    const birdSteal = o => entities.push(new BirdSteal(o));
    const sticky = (from, to, word, onArrive) => entities.push(new StickyFly(from, to, word, onArrive));
    // Window coordinates -> stage coordinates
    const toStage = function (clientX, clientY) {
        const s = stage.getBoundingClientRect(), k = s.width / 1280;
        return { x: (clientX - s.left) / k, y: (clientY - s.top) / k };
    };
    const BIRD_TIME = BIRD_OUT + BIRD_GRAB + BIRD_BACK;
    const clear = () => { entities = []; };
    const setPersistent = fn => { persistent = fn; };

    // Draw a player's brush cursor; tip of the brush is at (x, y)
    const drawBrush = function (c, color, x, y, bob, scale) {
        const s = scale || 1;
        const sprite = color === "orange" ? img.brushOrange : img.brushPurple;
        c.drawImage(sprite, x - 2 * s, y - 46 * s + (bob || 0), 48 * s, 48 * s);
    };

    return { init, rectOf, centerOf, toStage, floatText, drop, ring, projectile, splat, wipe, birdSteal, sticky, clear, setPersistent, drawBrush, COLORS, BIRD_TIME };
})();
