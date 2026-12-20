/* Account sign-in and self-registration for event participants. */
(() => {
  "use strict";
  const { get, post } = window.MC;
  const $ = (id) => document.getElementById(id);

  const params = new URLSearchParams(location.search);
  function nextTarget(role) {
    const next = (params.get("next") || "").replace(/^\//, "");
    if (role === "participant") return "/events.html";
    if (next === "events.html") return "/events.html";
    if (role === "reviewer" || next === "operations.html") return "/operations.html";
    return "/admin.html";
  }

  document.addEventListener("DOMContentLoaded", () => {
    const form = $("login-form");
    const button = $("login-submit");
    const toggle = $("signup-toggle");
    let registering = params.get("mode") === "register";

    function setMode() {
      $("signup-name-field").hidden = $("signup-hint").hidden = !registering;
      $("signup-name").disabled = !registering;
      $("signup-name").required = registering;
      $("login-password").autocomplete = registering ? "new-password" : "current-password";
      $("login-title").textContent = registering ? "Create a participant account" : "Sign in to MutiaraChat";
      $("login-error").hidden = true;
      button.textContent = registering ? "Create account →" : "Sign in →";
      toggle.textContent = registering ? "Already have an account? Sign in" : "Create a participant account →";
    }
    toggle.addEventListener("click", () => {
      registering = !registering;
      $("login-password").value = "";
      setMode();
      $(registering ? "signup-name" : "login-email").focus();
    });
    setMode();

    get("/api/meta").then(({ demoAccounts }) => {
      if (!demoAccounts) return;
      $("login-demo-staff").textContent = "Project team · staff@mutiara.local / Staff123!";
      $("login-demo-admin").textContent = "Administrator · admin@mutiara.local / Admin123!";
      $("login-demo").hidden = false;
    }).catch(() => { /* Sign-in works independently of the optional demo hints. */ });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      const error = $("login-error");
      error.hidden = true;

      const email = $("login-email").value.trim();
      const password = $("login-password").value;
      toggle.disabled = button.disabled = true;
      button.textContent = registering ? "Creating account…" : "Signing in…";
      try {
        const result = registering
          ? await post("/api/auth/register", { email, password, name: $("signup-name").value.trim() })
          : await post("/api/auth/login", { email, password });
        location.replace(nextTarget(result.user.role));
      } catch (err) {
        error.textContent = err.message || "Sign-in failed.";
        error.hidden = false;
        toggle.disabled = button.disabled = false;
        button.textContent = registering ? "Create account →" : "Sign in →";
      }
    });
  });
})();
