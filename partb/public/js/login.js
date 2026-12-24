/* Account sign-in and self-registration for event participants. */
(() => {
  "use strict";
  const { get, post } = window.MC;
  const $ = (id) => document.getElementById(id);

  const params = new URLSearchParams(location.search);
  const next = (params.get("next") || "").replace(/^\//, "");
  const eventId = next === "events.html" && /^[1-9]\d{0,14}$/.test(params.get("eventId"))
    ? params.get("eventId") : "";
  function nextTarget(role) {
    if (next === "events.html") return "/events.html" + (eventId ? "?eventId=" + eventId : "");
    if (role === "participant") {
      if (next === "admin.html") return "/events.html?access=admin";
      if (next === "operations.html") return "/events.html?access=operations";
      return "/events.html";
    }
    if (role === "reviewer" && next === "admin.html") return "/operations.html?access=admin";
    if (role === "reviewer" || next === "operations.html") return "/operations.html";
    return "/admin.html";
  }

  document.addEventListener("DOMContentLoaded", () => {
    const form = $("login-form");
    const button = $("login-submit");
    const toggle = $("signup-toggle");
    let registering = params.get("mode") === "register";
    const context = $("login-context");
    if (next === "admin.html") {
      context.textContent = "The dashboard is for project staff and administrators. Participant accounts can book events and view e-passes.";
    } else if (next === "operations.html") {
      context.textContent = "Event operations are for staff, administrators and reviewers. Participants can manage e-passes on the Events page.";
    } else if (eventId) {
      context.textContent = "We’ll return you to your selected session. Choose Register there to reserve your seat.";
      $("signup-hint").textContent = "Use a fictional email and a password of at least eight characters. Creating an account does not reserve a seat.";
    }
    context.hidden = !context.textContent;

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
