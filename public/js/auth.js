// ============================================================
//  Authentication: register, sign in, sign out, session check
// ============================================================
const Auth = (function () {
    let user = null;
    const getUser = () => user;

    const post = (url, data) => fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data)
    }).then(res => res.json());

    const validate = function (onSuccess, onError) {
        fetch("/validate").then(r => r.json()).then(json => {
            if (json.status === "success") { user = json.user; onSuccess(user); }
            else if (onError) onError(json.error);
        }).catch(() => onError && onError("Server unavailable"));
    };

    const signin = function (username, password, onSuccess, onError) {
        post("/signin", { username, password }).then(json => {
            if (json.status === "success") { user = json.user; onSuccess(user); }
            else onError(json.error);
        }).catch(() => onError("Cannot reach the server."));
    };

    const register = function (username, password, confirm, onSuccess, onError) {
        post("/register", { username, password, confirm }).then(json => {
            if (json.status === "success") { user = json.user; onSuccess(user); }
            else onError(json.error, json.field);
        }).catch(() => onError("Cannot reach the server."));
    };

    const signout = function (onDone) {
        fetch("/signout").then(r => r.json()).then(() => { user = null; onDone(); })
            .catch(() => { user = null; onDone(); });
    };

    // ---------- form validation (client side) ----------
    const rules = {
        username: v => /^[A-Za-z0-9_]{3,16}$/.test(v) ? "" : "Use 3-16 letters, numbers or underscores.",
        password: v => v.length >= 6 ? "" : "Password must be at least 6 characters.",
        confirm: (v, form) => v === $(form).find("[name=password]").val() ? "" : "Passwords do not match."
    };

    const checkField = function (form, name, showEmpty) {
        const $in = $(form).find(`[name=${name}]`);
        const v = $in.val();
        let err = rules[name](v, form);
        if (!v && !showEmpty) err = "";
        $(form).find(`.field-error[data-for=${name}]`).text(err);
        $in.toggleClass("invalid", !!err);
        return !rules[name](v, form);
    };

    const initUI = function (onSignedIn) {
        // tabs
        $(".tab").on("click", function () {
            $(".tab").removeClass("active");
            $(this).addClass("active");
            const tab = $(this).data("tab");
            $("#signin-form").toggle(tab === "signin");
            $("#register-form").toggle(tab === "register");
            $(".form-error").text("");
        });

        // live validation while typing
        $("#register-form input").on("input blur", function () {
            checkField("#register-form", this.name, false);
            if (this.name === "password" && $("#register-form [name=confirm]").val()) checkField("#register-form", "confirm", false);
        });

        $("#signin-form").on("submit", function (e) {
            e.preventDefault();
            const username = $(this).find("[name=username]").val().trim();
            const password = $(this).find("[name=password]").val();
            if (!username || !password) return $("#signin-error").text("Please enter your username and password.");
            $("#signin-error").text("");
            signin(username, password, u => {
                this.reset();
                onSignedIn(u);
            }, err => $("#signin-error").text(err));
        });

        $("#register-form").on("submit", function (e) {
            e.preventDefault();
            const form = this;
            const ok = ["username", "password", "confirm"].map(n => checkField(form, n, true)).every(Boolean);
            if (!ok) return $("#register-error").text("Please fix the highlighted fields.");
            $("#register-error").text("");
            const username = $(form).find("[name=username]").val().trim();
            const password = $(form).find("[name=password]").val();
            const confirm = $(form).find("[name=confirm]").val();
            register(username, password, confirm, u => {
                form.reset();
                $(form).find(".field-error").text("");
                onSignedIn(u);     // auto sign-in after registering
            }, (err, field) => {
                if (field) {
                    $(form).find(`.field-error[data-for=${field}]`).text(err);
                    $(form).find(`[name=${field}]`).addClass("invalid");
                }
                $("#register-error").text(err);
            });
        });
    };

    return { getUser, validate, signin, register, signout, initUI };
})();
