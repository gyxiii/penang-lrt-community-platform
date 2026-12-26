/* The dashboard is restricted to staff and administrators. */
(() => {
  "use strict";
  const { get, post } = window.MC;
  const $ = (id) => document.getElementById(id);

  document.addEventListener("DOMContentLoaded", () => {
    const form = $("login-form");
    const button = $("login-submit");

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
      button.disabled = true;
      button.textContent = "Signing in…";
      try {
        await post("/api/auth/login", { email, password });
        location.replace("/admin.html");
      } catch (err) {
        error.textContent = err.message || "Sign-in failed.";
        error.hidden = false;
        button.disabled = false;
        button.textContent = "Sign in →";
      }
    });
  });
})();
