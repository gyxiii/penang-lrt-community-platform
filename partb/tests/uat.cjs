"use strict";
// Local browser checks for the 12 scenarios in report §6.6. Run with Node 24:
// npm install --no-save --package-lock=false playwright
// npx playwright install chromium   (skip if using the default Edge on Windows)
// node tests/uat.cjs               (set UAT_CHANNEL=chromium to choose Chromium)
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { chromium } = require("playwright");

// Never use an existing site's configuration, cookies or database.
Object.assign(process.env, {
  HOST: "127.0.0.1", PORT: "0", DB_FILE: ":memory:",
  TRUST_HTTPS_PROXY: "0", IDLE_MINUTES: "30", NODE_ENV: "test", SECURE_COOKIE: "0", SESSION_HOURS: "1",
  ADMIN_PASSWORD: "", STAFF_PASSWORD: "",
});
const server = require("../server");
const pageErrors = [];
let passed = 0;

async function check(id, description, action) {
  try {
    await action();
    assert.deepEqual(pageErrors, []);
    console.log(`PASS UAT-${id}  ${description}`);
    passed++;
  } catch (error) {
    console.error(`FAIL UAT-${id}  ${description}`, pageErrors);
    throw error;
  }
}

async function newPage(browser, baseURL, width) {
  const context = await browser.newContext({
    baseURL, viewport: { width, height: 900 }, serviceWorkers: "block",
  });
  context.setDefaultTimeout(8000);
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort()
  );
  const page = await context.newPage();
  page.on("pageerror", (err) => pageErrors.push(err.message));
  return page;
}

async function assertText(page, selector, expected) {
  const element = page.locator(selector);
  await element.waitFor();
  assert.equal((await element.innerText()).trim(), expected, selector);
}

async function checkRedirect(page) {
  const response = await page.goto("/admin.html");
  assert.equal(new URL(page.url()).pathname, "/login.html");
  assert.equal(new URL(response.request().redirectedFrom().url()).pathname, "/admin.html");
  await page.locator("#login-form").waitFor();
}

async function signIn(page, password) {
  await page.fill("#login-email", "staff@mutiara.local");
  await page.fill("#login-password", password);
  await page.click("#login-submit");
}

async function run(browser, baseURL) {
  const [staff, guest, visitor] = await Promise.all(
    [1400, 1280, 390].map((width) => newPage(browser, baseURL, width))
  );
  const reports = staff.locator("#ad-list [data-reference]");
  const sample = "MC-FB-DEMO-002";
  const note = "The sample walkway now has signs at both ends.";
  const title = "Missing signs near the crossing";

  await check("01", "Signed-out visitors are redirected to sign-in", () => checkRedirect(staff));

  await check("02", "Staff can sign in and view the complete queue", async () => {
    await signIn(staff, "Staff123!");
    await reports.first().waitFor();
    assert.equal(new URL(staff.url()).pathname, "/admin.html");
    assert.equal(await reports.count(), 3);
    await staff.locator("#ad-logout").waitFor();
  });

  await check("03", "Incorrect password shows an error and grants no session", async () => {
    await guest.goto("/login.html");
    await signIn(guest, "Incorrect123!");
    await guest.locator("#login-error").waitFor();
    assert.match(await guest.innerText("#login-error"), /incorrect/i);
    await checkRedirect(guest);
  });

  await check("04", "The queue applies status and area together", async () => {
    await staff.selectOption("#ad-status", "In Progress");
    await staff.selectOption("#ad-area", "george-town");
    await staff.locator("#ad-empty").waitFor();
    assert.equal(await reports.count(), 0);
    await staff.selectOption("#ad-area", "gelugor");
    await reports.first().waitFor();
    assert.equal(await reports.count(), 1);
    assert.equal(await reports.first().getAttribute("data-reference"), sample);
    await staff.click("#ad-reset");
    await reports.nth(2).waitFor();
  });

  await check("05", "A staff update appends one history entry and displays success", async () => {
    await staff.click(`#ad-list [data-reference="${sample}"]`);
    await assertText(staff, "#ad-current-status", "In Progress");
    const history = staff.locator("#ad-history li");
    const before = await history.count();
    await staff.selectOption("#ad-next-status", "Responded");
    await staff.fill("#ad-note", note);
    await staff.click("#ad-save");
    await staff.locator("#ad-update-success").waitFor();
    await assertText(staff, "#ad-current-status", "Responded");
    assert.equal(await history.count(), before + 1);
    await assertText(staff, "#ad-history li:last-child p", note);
  });

  await check("06", "An independent public session sees the status and reply", async () => {
    await visitor.goto("/tracking.html");
    await visitor.fill("#tracking-reference", sample);
    await visitor.click("#tracking-form button");
    await assertText(visitor, "#report-reference", sample);
    await assertText(visitor, "#report-status", "Responded");
    await assertText(visitor, "#report-response-text", note);
  });

  await check("07", "Short form entries show field errors and create no report", async () => {
    await visitor.goto("/feedback.html");
    await visitor.fill("#feedback-title", "Hi");
    await visitor.selectOption("#feedback-category", "Pedestrian access");
    await visitor.selectOption("#feedback-area", "gelugor");
    await visitor.fill("#feedback-location", "Sample crossing near the station");
    await visitor.fill("#feedback-description", "Too short");
    await visitor.click("#submit-feedback");
    await visitor.locator("#title-error").waitFor();
    await visitor.locator("#description-error").waitFor();
    await staff.reload();
    await reports.first().waitFor();
    assert.equal(await reports.count(), 3);
  });

  await check("08", "A valid submission creates a receipt and a staff queue entry", async () => {
    await visitor.fill("#feedback-title", title);
    await visitor.fill("#feedback-description", "Please add directions at the sample crossing.");
    await visitor.click("#submit-feedback");
    await assertText(visitor, "#receipt-title", title);
    const reference = await visitor.inputValue("#receipt-reference");
    assert.match(reference, /^MC-FB-[A-Z0-9]{6,}$/);
    await assertText(visitor, "#receipt-status", "Submitted");
    await staff.reload();
    await assertText(staff, `#ad-list [data-reference="${reference}"] strong`, title);
    assert.equal(await reports.count(), 4);
    await visitor.click("#receipt-track");
    await assertText(visitor, "#report-reference", reference);
  });

  await check("09", "An unknown reference displays the empty state without prior results", async () => {
    await visitor.fill("#tracking-reference", "MC-FB-DEMO-999");
    await visitor.click("#tracking-form button");
    await visitor.locator("#tracking-empty").waitFor();
    assert.equal(await visitor.isVisible("#tracking-result"), false);
    assert.ok(!(await visitor.innerText("body")).includes(title));
  });

  await check("10", "Keyword filtering updates announcement cards and count", async () => {
    await guest.goto("/announcements.html");
    const cards = guest.locator("#announcement-list article");
    await cards.nth(3).waitFor();
    await guest.fill("#search-input", "Pedestrian");
    await guest.locator("#results-count").filter({ hasText: /^1 announcement\b/ }).waitFor();
    assert.equal(await cards.count(), 1);
    await assertText(guest, "#announcement-list h3", "Pedestrian access arrangement");
  });

  await check("11", "Selecting the Gelugor marker opens its linked notice", async () => {
    await guest.goto("/map.html");
    await guest.click('.mc-map-pin[aria-label="View Gelugor construction details"]');
    await guest.click("#map-detail #map-read-notice");
    await assertText(guest, "#announcement-detail h1", "Pedestrian access arrangement");
    assert.equal(new URL(guest.url()).searchParams.get("id"), "MC-DEMO-002");
  });

  await check("12", "After sign-out, revisiting the admin page requires sign-in", async () => {
    await staff.click("#ad-logout");
    await staff.waitForURL((url) => url.pathname === "/login.html");
    await checkRedirect(staff);
  });
}

async function main() {
  let browser;
  try {
    if (!server.listening) await once(server, "listening");
    const baseURL = `http://127.0.0.1:${server.address().port}`;
    const channel = process.env.UAT_CHANNEL || (process.platform === "win32" ? "msedge" : undefined);
    browser = await chromium.launch({ channel, headless: true });
    console.log(`Local UAT: ${baseURL}, ${channel || "chromium"} ${browser.version()}, Node ${process.version}`);
    await run(browser, baseURL);
    assert.equal(passed, 12);
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      server.close();
      server.closeAllConnections();
      console.log(`${passed}/12 local browser scenarios passed`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
