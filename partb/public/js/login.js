/* Staff sign-in form. */
(() => {
  "use strict";
  const { post } = window.MC;
  const $ = (id) => document.getElementById(id);

  function nextTarget() {
    const next = new URLSearchParams(location.search).get("next") || "admin.html";
    return /^\/?[A-Za-z0-9._-]+\.html(\?.*)?$/.test(next) ? next : "admin.html";
  }

  document.addEventListener("DOMContentLoaded", () => {
    const form = $("login-form");
    if (!form) return;

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const error = $("login-error");
      error.hidden = true;

      const email = $("login-email").value.trim();
      const password = $("login-password").value;
      if (!email || password.length < 8) {
        error.textContent = "Enter your email address and password.";
        error.hidden = false;
        return;
      }

      const button = $("login-submit");
      button.disabled = true;
      button.textContent = "Signing in…";
      try {
        await post("/api/auth/login", { email, password });
        location.assign(nextTarget());
      } catch (err) {
        error.textContent = err.message || "Sign-in failed.";
        error.hidden = false;
        button.disabled = false;
        button.textContent = "Sign in →";
      }
    });
  });
})();
