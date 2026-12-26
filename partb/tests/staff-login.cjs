"use strict";
// node --experimental-sqlite tests/staff-login.cjs
// Fresh logins only: no existing user profile, service URL, database or credentials.
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { test, before, after } = require("node:test");
const { chromium } = require("playwright");

const secret = () => randomBytes(24).toString("base64url");
const passwords = { staff: secret(), admin: secret() };
const reference = "MC-FB-DEMO-002";
const report = "/admin.html?reference=" + reference;
let server, browser, baseURL;

before(async () => {
  Object.assign(process.env, {
    HOST: "127.0.0.1", PORT: "0", NODE_ENV: "test", DB_FILE: ":memory:",
    SECURE_COOKIE: "0", TRUST_HTTPS_PROXY: "0", SESSION_HOURS: "8", IDLE_MINUTES: "30",
    STAFF_PASSWORD: passwords.staff, ADMIN_PASSWORD: passwords.admin,
  });
  server = require("../server");
  if (!server.listening) await once(server, "listening");
  baseURL = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({
    headless: true, channel: process.env.UAT_CHANNEL || (process.platform === "win32" ? "msedge" : undefined),
  });
});

after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function freshPage(t, width = 1280) {
  const ctx = await browser.newContext({ baseURL, serviceWorkers: "block", viewport: { width, height: 760 } });
  ctx.setDefaultTimeout(8000);
  const errors = [];
  ctx.on("page", page => page.on("pageerror", e => errors.push(e.name)));
  await ctx.route("**/*", route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  t.after(async () => {
    await ctx.close();
    assert.deepEqual(errors, []);
  });
  return ctx.newPage();
}

async function submit(page, role, password = passwords[role], email = role + "@mutiara.local") {
  await page.fill("#login-email", email.toUpperCase());
  await page.fill("#login-password", password);
  const response = page.waitForResponse(res => res.url() === baseURL + "/api/auth/login");
  await page.press("#login-password", "Enter");
  return (await response).status();
}

async function checkRole(page, role) {
  await page.waitForURL(url => url.pathname === "/admin.html");
  await page.locator("#ad-list .ad-row").first().waitFor();
  assert.match(await page.innerText(".ad-session-bar"), new RegExp("· " + role));
  assert.equal(await page.innerText(".page-heading .eyebrow"),
    role === "admin" ? "ADMINISTRATOR WORKSPACE" : "STAFF WORKSPACE");
  assert.equal(await page.isVisible("#ad-tab-users"), role === "admin");
  const response = await page.request.get("/api/users");
  assert.equal(response.status(), role === "admin" ? 200 : 403);
}

test("A failed mobile login stays anonymous. A valid retry opens the requested report", async t => {
  const p = await freshPage(t, 390);
  await p.goto(report);
  assert.equal(new URL(p.url()).pathname, "/login.html");
  assert.equal(await submit(p, "staff", secret()), 401);
  await p.locator("#login-error").waitFor();
  assert.equal((await (await p.request.get("/api/auth/me")).json()).user, null);
  assert.equal(await submit(p, "staff"), 200);
  await checkRole(p, "staff");
  await p.locator("#ad-detail-body").waitFor();
  assert.ok((await p.innerText("#ad-reference")).includes(reference));
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await p.goto("/login.html?next=/index.html");
  assert.equal(new URL(p.url()).pathname, "/admin.html");
});

test("An interrupted sign-in can be retried without reloading the page", async t => {
  const p = await freshPage(t, 390);
  await p.goto("/login.html");
  await p.route("**/api/auth/login", route => route.abort(), { times: 1 });
  await p.fill("#login-email", "staff@mutiara.local");
  await p.fill("#login-password", passwords.staff);
  await p.click("#login-submit");
  await p.locator("#login-error").waitFor();
  assert.match(await p.innerText("#login-error"), /check your connection/i);
  assert.equal(await p.isEnabled("#login-submit"), true);
  assert.equal((await (await p.request.get("/api/auth/me")).json()).user, null);
  await p.click("#login-submit");
  await checkRole(p, "staff");
});

test("An expired session explains reauthentication and restores the selected record", async t => {
  const p = await freshPage(t);
  await p.goto("/login.html");
  assert.equal(await submit(p, "staff"), 200);
  await p.click('#ad-list [data-reference="' + reference + '"]');
  await p.locator("#ad-detail-body").waitFor();
  await p.context().clearCookies({ name: "mc_sid" });
  await p.click("#ad-reset");
  await p.locator("#login-error").waitFor();
  assert.match(await p.innerText("#login-error"), /session has ended/i);
  assert.equal(await submit(p, "staff"), 200);
  await p.locator("#ad-detail-body").waitFor();
  assert.ok((await p.innerText("#ad-reference")).includes(reference));
});

test("Signing out clears both open dashboards, including with a stale request token", async t => {
  const p = await freshPage(t);
  await p.goto("/login.html");
  assert.equal(await submit(p, "admin"), 200);
  await checkRole(p, "admin");
  await p.click("#ad-tab-users");
  await p.locator("#ad-users .ad-account").first().waitFor();
  const other = await p.context().newPage();
  await other.goto(report);
  await other.locator("#ad-detail-body").waitFor();
  await p.context().addCookies([{ name: "mc_csrf", value: secret(), url: baseURL }]);
  const logout = p.waitForResponse(res => res.url() === baseURL + "/api/auth/logout");
  await p.click("#ad-logout");
  assert.equal((await logout).status(), 200);
  for (const page of [p, other]) {
    await page.locator("#login-form").waitFor();
    assert.equal(await page.locator(".ad-session-bar").count(), 0);
  }
  assert.equal((await p.request.get("/api/feedback")).status(), 403);
  assert.equal((await p.context().cookies()).some(cookie => cookie.name === "mc_sid"), false);
  assert.equal(await submit(p, "staff"), 200);
  await checkRole(p, "staff");
  await checkRole(other, "staff");
});

test("An interrupted logout never presents a false signed-out state", async t => {
  const p = await freshPage(t);
  await p.goto("/login.html");
  assert.equal(await submit(p, "staff"), 200);
  await checkRole(p, "staff");
  await p.route("**/api/auth/logout", route => route.abort(), { times: 1 });
  await p.click("#ad-logout");
  await p.locator("#ad-error").waitFor();
  assert.match(await p.innerText("#ad-error"), /sign-out was not confirmed/i);
  assert.equal((await p.request.get("/api/feedback")).status(), 200);
  await p.click("#ad-logout");
  await p.locator("#login-form").waitFor();
  assert.equal((await p.request.get("/api/feedback")).status(), 403);
});

test("A rejected update keeps the staff session and unsent reply without replaying it", async t => {
  const p = await freshPage(t);
  await p.goto(report);
  assert.equal(await submit(p, "staff"), 200);
  await p.locator("#ad-detail-body").waitFor();
  const note = "The temporary crossing now has signs at both ends.";
  const items = p.locator("#ad-history li");
  const count = await items.count();
  await p.selectOption("#ad-next-status", "Responded");
  await p.fill("#ad-note", note);
  await p.context().addCookies([{ name: "mc_csrf", value: secret(), url: baseURL }]);
  await p.click("#ad-save");
  await p.locator("#ad-update-error").waitFor();
  assert.match(await p.innerText("#ad-update-error"), /still signed in/i);
  assert.equal(await p.inputValue("#ad-note"), note);
  assert.equal(await items.count(), count);
  await p.click("#ad-save");
  await p.locator("#ad-update-success").waitFor();
  assert.equal(await items.count(), count + 1);
});

test("A locally created staff member must sign in again after an administrator changes their role", async t => {
  const admin = await freshPage(t);
  const member = await freshPage(t, 390);
  const email = "new-officer@example.test";
  const password = secret();
  await admin.goto("/login.html");
  assert.equal(await submit(admin, "admin"), 200);
  await checkRole(admin, "admin");
  await admin.click("#ad-tab-users");
  await admin.click("#ad-account-editor summary");
  await admin.fill("#ad-user-name", "Test Officer");
  await admin.fill("#ad-user-email", email);
  await admin.fill("#ad-user-password", password);
  await admin.selectOption("#ad-user-role", "staff");
  await admin.click("#ad-create-user");
  await admin.locator("#ad-user-success").waitFor();
  await member.goto("/login.html");
  assert.equal(await submit(member, "staff", password, email), 200);
  await checkRole(member, "staff");
  const row = admin.locator("#ad-users .ad-account").filter({ hasText: email });
  await row.locator("select").selectOption("admin");
  await row.locator("button").click();
  await admin.locator("#ad-user-success").filter({ hasText: "sign in again" }).waitFor();
  await member.click("#ad-reset");
  await member.locator("#login-error").waitFor();
  assert.equal((await member.request.get("/api/users")).status(), 403);
  assert.equal(await submit(member, "admin", password, email), 200);
  await checkRole(member, "admin");
});

test("Missing cookies do not cause a silent return to the login form", async t => {
  const p = await freshPage(t);
  await p.goto("/login.html");
  // Simulate a browser losing the session between a real login and the first GET.
  await p.route("**/api/auth/me", async route => {
    await p.context().clearCookies({ name: "mc_sid" });
    await route.continue();
  }, { times: 1 });
  assert.equal(await submit(p, "staff"), 200);
  await p.locator("#login-error").waitFor();
  assert.match(await p.innerText("#login-error"), /allow cookies/i);
  assert.equal((await p.request.get("/api/feedback")).status(), 403);
  assert.equal(await p.isEnabled("#login-submit"), true);
});
