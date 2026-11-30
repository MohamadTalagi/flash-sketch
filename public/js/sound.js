// Sound effects and background music, using the <audio> tags in index.html
const Sound = (function () {
    let muted = false;
    try { muted = localStorage.getItem("fs-muted") === "1"; } catch (e) { /* storage unavailable */ }

    const volumes = { tick: 0.5, beep: 0.6, go: 0.6, correct: 0.7, wrong: 0.6, whoosh: 0.7, splat: 0.8,
        bird: 0.7, flip: 0.6, item: 0.7, fanfare: 0.7 };

    // Play a sound effect (cloned so the same sound can overlap)
    const play = function (name) {
        if (muted) return;
        const el = document.getElementById("snd-" + name);
        if (!el) return;
        const a = el.cloneNode();
        a.volume = volumes[name] || 0.6;
        a.play().catch(() => {});
    };

    const bgm = () => document.getElementById("snd-bgm");

    const startMusic = function () {
        const m = bgm();
        m.volume = 0.25;
        m.currentTime = 0;
        if (!muted) m.play().catch(() => {});
    };
    const stopMusic = function () {
        bgm().pause();
    };

    const toggleMute = function () {
        muted = !muted;
        try { localStorage.setItem("fs-muted", muted ? "1" : "0"); } catch (e) { /* ignore */ }
        if (muted) bgm().pause();
        else if ($("#game-page").is(":visible")) bgm().play().catch(() => {});
        updateButtons();
    };
    const updateButtons = function () {
        $(".mute-btn").html(muted ? "&#128263;" : "&#128264;");
    };

    $(function () {
        updateButtons();
        $(".mute-btn").on("click", function () {
            toggleMute();
            this.blur();
        });
    });

    return { play, startMusic, stopMusic, toggleMute };
})();
