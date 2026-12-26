/* The dashboard is restricted to staff and administrators. */
(() => {
  "use strict";
  const { get, post, sessionChannel } = window.MC;
  const $ = (id) => document.getElementById(id);

  document.addEventListener("DOMContentLoaded", () => {
    const form = $("login-form");
    const button = $("login-submit");
    const error = $("login-error");
    const params = new URLSearchParams(location.search);
    const reference = params.get("reference");
    const dashboard = /^MC-FB-[A-Z0-9-]{3,32}$/i.test(reference)
      ? "/admin.html?reference=" + reference.toUpperCase() : "/admin.html";
    const channel = sessionChannel();
    if (channel) channel.onmessage = ({ data }) => {
      if (data === "signed-in") location.replace(dashboard);
    };
    if (params.get("reason") === "ended") {
      error.textContent = "Your session has ended. Sign in again to continue.";
      error.hidden = false;
    }

    get("/api/meta").then(({ demoAccounts }) => {
      if (!demoAccounts) return;
      $("login-demo-staff").textContent = "Project team · staff@mutiara.local / Staff123!";
      $("login-demo-admin").textContent = "Administrator · admin@mutiara.local / Admin123!";
      $("login-demo").hidden = false;
    }).catch(() => { /* Sign-in works independently of the optional demo hints. */ });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      error.hidden = true;

      const email = $("login-email").value.trim();
      const password = $("login-password").value;
      button.disabled = true;
      button.textContent = "Signing in…";
      try {
        const signedIn = await post("/api/auth/login", { email, password });
        // A successful response alone does not mean the browser kept the session.
        const current = await get("/api/auth/me");
        if (!signedIn?.user || current?.user?.id !== signedIn.user.id) {
          throw new Error("The browser could not keep your session. Allow cookies for this site and sign in again.");
        }
        channel?.postMessage("signed-in");
        location.replace(dashboard);
      } catch (err) {
        if (err.status === 403) {
          error.textContent = "The sign-in page is out of date. Refresh the page and try again.";
        } else if (err instanceof TypeError) {
          error.textContent = "We could not confirm sign-in. Check your connection and try again.";
        } else {
          error.textContent = err.message || "Sign-in failed.";
        }
        error.hidden = false;
        error.focus();
        button.disabled = false;
        button.textContent = "Sign in →";
      }
    });
  });
})();
