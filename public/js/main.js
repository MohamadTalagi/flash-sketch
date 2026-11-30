// ============================================================
//  Main: page switching, socket connection, start-up
// ============================================================
const Main = (function () {
    // The socket connects only after signing in (the server reads the login session)
    const socket = io({ autoConnect: false });

    const showPage = function (name) {
        $(".page").hide();
        $(`#${name}-page`).show();
        if (name === "game") Game.fitStage();
        else Sound.stopMusic();
    };

    const toast = function (msg) {
        $("#toast").text(msg).addClass("show");
        clearTimeout(toast.t);
        toast.t = setTimeout(() => $("#toast").removeClass("show"), 3000);
    };

    const onSignedIn = function (user) {
        $("#me-name").text(user.username);
        Character.refresh();
        $("#auth").hide();
        $("#lobby").show();
        Lobby.clearRoomView && Lobby.clearRoomView();
        if (!socket.connected) socket.connect();
        Lobby.refreshTop();
        showPage("home");
    };

    const showSignedOut = function (msg) {
        $("#lobby").hide();
        $("#auth").show();
        if (msg) $("#signin-error").text(msg);
        showPage("home");
    };

    $(function () {
        Lobby.init(socket);
        Game.init(socket);
        GameOver.init(socket);
        Character.init(socket);
        Auth.initUI(onSignedIn);

        $("#signout-btn").on("click", () => {
            Auth.signout(() => {
                socket.disconnect();
                showSignedOut();
            });
        });

        socket.on("connect", () => socket.emit("getLobby"));
        socket.on("notice", toast);
        socket.on("kicked", () => {
            socket.disconnect();
            showSignedOut("This account was opened in another window. Sign in again to play here.");
        });
        socket.on("disconnect", reason => {
            if (reason === "io server disconnect" || reason === "io client disconnect") return;
            toast("Connection lost - trying to reconnect...");
        });

        // Keep the login session: check it when the page loads
        Auth.validate(onSignedIn, () => showSignedOut());
    });

    return { showPage, toast, socket };
})();
