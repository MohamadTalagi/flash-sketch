// ============================================================
//  FX layer: one canvas over the whole game stage that draws the
//  animated sprites (brush cursors, ink bottles, splats, red birds,
//  floating text, paint particles).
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
    function Splat(rect, cx, cy, life) {
        this.rect = rect; this.cx = cx; this.cy = cy; this.life = life; this.age = 0;
        const R = Math.sqrt((rect.w * rect.h / 3) / Math.PI); // about a third of the card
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
    Splat.prototype.update = function (dt) { this.age += dt; return this.age < this.life; };
    Splat.prototype.draw = function (c) {
        const grow = Math.min(1, this.age / 120);
        const fade = this.age > this.life - 400 ? (this.life - this.age) / 400 : 1;
        c.save();
        c.beginPath(); c.rect(this.rect.x, this.rect.y, this.rect.w, this.rect.h); c.clip();
        c.translate(this.cx, this.cy);
        c.globalAlpha = Math.max(0, fade);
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

    // The Sneaky Red Bird flies in, hangs a "NO PEEKING!" sign over the word box, then flies off with it
    function BirdCover(getRect, hold, from) {
        this.getRect = getRect; this.hold = hold; this.age = 0;
        this.from = from || { x: 1400, y: -80 };
        this.inT = 520; this.outT = 650; this.unfurl = 180;
        this.feathered = false;
    }
    BirdCover.prototype.update = function (dt) {
        this.age += dt;
        if (!this.feathered && this.age >= this.inT) {
            this.feathered = true;
            const r = this.getRect();
            if (r) for (let i = 0; i < 5; i++) entities.push(new Feather(r.x + r.w - 72 + (Math.random() - 0.5) * 70, r.y + r.h / 2 + (Math.random() - 0.5) * 30));
        }
        return this.age < this.inT + this.hold + this.outT;
    };
    BirdCover.prototype.drawSign = function (c, r, open) {
        if (open <= 0) return;
        const sx = r.x - 6, sy = r.y - 4, sw = r.w + 12, sh = r.h + 10;
        const sway = Math.sin(this.age / 260) * 0.008;
        c.save();
        c.translate(sx + sw / 2, sy);
        c.rotate(sway);
        c.scale(1, open);
        // shadow + paper
        c.fillStyle = "rgba(0,0,0,.28)";
        c.beginPath(); c.roundRect(-sw / 2 + 4, 5, sw, sh, 12); c.fill();
        c.fillStyle = "#fff6e6"; c.strokeStyle = "#c3102c"; c.lineWidth = 4;
        c.beginPath(); c.roundRect(-sw / 2, 0, sw, sh, 12); c.fill(); c.stroke();
        c.setLineDash([9, 6]); c.lineWidth = 2; c.strokeStyle = "#ff9aa8";
        c.beginPath(); c.roundRect(-sw / 2 + 9, 9, sw - 18, sh - 18, 8); c.stroke();
        c.setLineDash([]);
        // text
        c.font = "700 34px Fredoka, Arial, sans-serif";
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillStyle = "#c3102c";
        c.fillText("NO PEEKING!", -60, sh / 2 + 2);
        c.restore();
    };
    BirdCover.prototype.draw = function (c) {
        const r = this.getRect();
        if (!r) return;
        const perch = { x: r.x + r.w - 72, y: r.y + r.h / 2 + 2 };   // the bird holds the sign up from its right end
        let x, y, open = 0;
        const holdEnd = this.inT + this.hold;
        if (this.age < this.inT) {                          // flying in from the thrower
            const t = ease(this.age / this.inT);
            x = this.from.x + (perch.x - this.from.x) * t;
            y = this.from.y + (perch.y - this.from.y) * t - Math.sin(Math.PI * t) * 50;
        } else if (this.age < holdEnd) {                    // hovering, sign covers the word
            x = perch.x + Math.sin(this.age / 180) * 4;
            y = perch.y + Math.sin(this.age / 120) * 3;
            open = Math.min(1, (this.age - this.inT) / this.unfurl);
        } else {                                            // rolling the sign up and flying away
            const t = ease((this.age - holdEnd) / this.outT);
            x = perch.x + (-180 - perch.x) * t;
            y = perch.y + (-110 - perch.y) * t;
            open = Math.max(0, 1 - (this.age - holdEnd) / 160);
        }
        this.drawSign(c, r, open);
        c.save();
        c.translate(x, y);
        c.scale(-1, 1);                                      // faces left (it comes from the opponent's side)
        c.drawImage(birdFrame(this.age), -66, -47, 132, 94);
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
    const splat = (rect, life) => {
        const m = 0.22;
        const cx = rect.x + rect.w * (m + Math.random() * (1 - 2 * m));
        const cy = rect.y + rect.h * (m + Math.random() * (1 - 2 * m));
        entities.push(new Splat(rect, cx, cy, life));
    };
    const birdCover = (getRect, hold, from) => entities.push(new BirdCover(getRect, hold, from));
    const clear = () => { entities = []; };
    const setPersistent = fn => { persistent = fn; };

    // Draw a player's brush cursor; tip of the brush is at (x, y)
    const drawBrush = function (c, color, x, y, bob, scale) {
        const s = scale || 1;
        const sprite = color === "orange" ? img.brushOrange : img.brushPurple;
        c.drawImage(sprite, x - 2 * s, y - 46 * s + (bob || 0), 48 * s, 48 * s);
    };

    return { init, rectOf, centerOf, floatText, drop, ring, projectile, splat, birdCover, clear, setPersistent, drawBrush, COLORS };
})();
