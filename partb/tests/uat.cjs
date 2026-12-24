"use strict";
// Local browser checks for the 12 scenarios in report §6.6 and follow-up regressions.
// Run with Node 24:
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
  const [staff, guest, visitor, tracking] = await Promise.all(
    [1400, 1280, 390, 1024].map((width) => newPage(browser, baseURL, width))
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
    await tracking.goto("/tracking.html?reference=" + sample);
    await assertText(tracking, "#report-status", "In Progress");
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
    await checkResultPosition(visitor);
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
    await guest.locator("#results-count").filter({ hasText: /^2 announcements\b/ }).waitFor();
    assert.equal(await cards.count(), 2);
    assert.deepEqual(await guest.locator("#announcement-list h3").allInnerTexts(),
      ["Step-free path to the bus stop", "Pedestrian access arrangement"]);
  });

  await check("11", "Selecting the Gelugor marker opens its linked notice", async () => {
    await guest.goto("/map.html");
    await guest.click('.mc-map-pin[aria-label="View Gelugor construction details"]');
    await guest.click("#map-detail #map-read-notice");
    await assertText(guest, "#announcement-detail h1", "Step-free path to the bus stop");
    assert.equal(new URL(guest.url()).searchParams.get("id"), "MC-DEMO-006");
  });

  await regressionChecks(staff, guest, visitor, tracking, sample, note);

  await check("12", "After sign-out, revisiting the admin page requires sign-in", async () => {
    await staff.click("#ad-logout");
    await staff.waitForURL((url) => url.pathname === "/login.html");
    await checkRedirect(staff);
  });
}

async function checkResultPosition(page) {
  const title = await page.locator("#report-title").boundingBox();
  const header = await page.locator(".site-header").boundingBox();
  const samples = await page.locator(".mc-sample-section").boundingBox();
  assert.ok(title.y >= header.y + header.height && title.y + title.height < page.viewportSize().height,
    JSON.stringify({ title, header }));
  assert.ok(title.y < samples.y);
}

async function regressionChecks(staff, guest, visitor, tracking, sample, note) {
  await check("R1", "Staff replies refresh on a separate open tracking page without losing focus", async () => {
    await tracking.locator("#report-response-text").filter({ hasText: note }).waitFor({ timeout: 21000 });
    await assertText(tracking, "#report-status", "Responded");
    await assertText(tracking, `[data-sample-reference="${sample}"] .mc-status`, "Responded");
    await checkResultPosition(tracking);
    const poll = tracking.waitForResponse(r => r.url().includes(sample + "?since="));
    await tracking.click("#refresh-tracking");
    assert.deepEqual(await (await poll).json(), { unchanged: true });
    await tracking.fill("#tracking-reference", "MC-FB-DEMO-001");
    assert.equal(await tracking.isVisible("#tracking-result"), false);
    assert.equal(new URL(tracking.url()).searchParams.has("reference"), false);
    for (const [width, height] of [[390, 844], [1280, 720], [844, 390]]) {
      await tracking.setViewportSize({ width, height });
      await tracking.goto("/tracking.html?reference=" + sample);
      await assertText(tracking, "#report-reference", sample);
      await checkResultPosition(tracking);
      assert.equal(await tracking.evaluate(() => document.activeElement.id), "tracking-result");
    }
  });

  await check("R2", "Home highlights current notices, and list filters survive details, back and reload", async () => {
    await guest.goto("/");
    await guest.locator("#home-announcements article").nth(2).waitFor();
    assert.deepEqual(await guest.locator("#home-announcements .notice-phase").allTextContents(), Array(3).fill("Current"));
    await guest.goto("/announcements.html");
    await guest.selectOption("#area-filter", "gelugor");
    await guest.selectOption("#type-filter", "Pedestrian access");
    await guest.fill("#search-input", "walkway");
    await guest.uncheck("#include-ended");
    await guest.locator("#results-count").filter({ hasText: /^1 announcement\b/ }).waitFor();
    await guest.click("#announcement-list .text-link");
    await assertText(guest, "#announcement-detail h1", "Step-free path to the bus stop");
    await guest.click(".detail-actions .button-secondary");
    const verify = async () => {
      await assertText(guest, "#announcement-list h3", "Step-free path to the bus stop");
      assert.equal(await guest.inputValue("#search-input"), "walkway");
      assert.equal(await guest.inputValue("#area-filter"), "gelugor");
      assert.equal(await guest.inputValue("#type-filter"), "Pedestrian access");
      assert.equal(await guest.isChecked("#include-ended"), false);
    };
    await verify();
    await guest.reload();
    await verify();
    await guest.click("#reset-filters");
    await guest.locator("#announcement-list article").nth(7).waitFor();
    assert.equal(new URL(guest.url()).search, "");
  });

  await check("R3", "A shared map URL follows the site and notice through refresh, close and reset", async () => {
    const selected = () => new URL(guest.url()).searchParams.get("notice");
    await guest.goto("/map.html?notice=MC-DEMO-002");
    await assertText(guest, "#map-detail h2", "Gelugor");
    await guest.click("#map-fit");
    assert.equal(selected(), null);
    await guest.click('#map-results [data-site="CS-GT-01"]');
    await guest.click('#map-detail [data-notice="MC-DEMO-001"]');
    assert.equal(selected(), "MC-DEMO-001");
    await guest.reload();
    await assertText(guest, "#map-detail h2", "George Town");
    assert.match(await guest.innerText("#map-detail"), /5\.414800, 100\.329000/);
    assert.equal(await guest.getAttribute("#map-read-notice", "href"), "announcement-detail.html?id=MC-DEMO-001");
    await guest.click("#map-detail-close");
    assert.equal(selected(), null);
    await guest.click('#map-results [data-site="CS-GE-01"]');
    assert.equal(selected(), "MC-DEMO-006");
    await guest.click("#map-reset-filters");
    assert.equal(selected(), null);
  });

  await check("R4", "Both sites 66 metres apart can be picked from one marker without moving coordinates", async () => {
    const notice = await staff.evaluate(() => window.MC.post("/api/announcements", {
      title: "Gate B crossing access", type: "Pedestrian access", area: "gelugor",
      startDate: "2026-12-25", endDate: "2027-02-01", impact: "Pedestrians should use the marked lane.",
      access: "Follow the ramp near Gate B.", location: { name: "Gelugor Gate B", lat: 5.356410, lng: 100.302562 }
    }));
    for (const width of [1280, 390]) {
      await guest.setViewportSize({ width, height: 844 });
      await guest.goto("/map.html");
      const group = guest.locator('.mc-map-pin[aria-label*="Gelugor"]');
      await group.first().waitFor();
      assert.equal(await group.count(), 1);
      assert.ok((await group.innerText()).includes("+"));
      await group.click();
      const choose = id => guest.click(`#map-nearby [data-site="${id}"]`);
      await choose(notice.locationId);
      await assertText(guest, "#map-detail h2", "Gelugor Gate B");
      assert.ok((await guest.innerText("#map-detail")).includes("5.356410, 100.302562"));
      assert.equal(new URL(guest.url()).searchParams.get("notice"), notice.id);
      assert.equal(await guest.getAttribute("#map-read-notice", "href"), "announcement-detail.html?id=" + notice.id);
      await guest.click(".leaflet-control-zoom-out");
      await choose("CS-GE-01");
      await assertText(guest, "#map-detail h2", "Gelugor");
      assert.ok((await guest.innerText("#map-detail")).includes("5.356000, 100.303000"));
      assert.equal(new URL(guest.url()).searchParams.get("notice"), "MC-DEMO-006");
    }
    await guest.setViewportSize({ width: 1280, height: 900 });
  });

  await check("R5", "All menu links are reachable on both short landscape phones and portrait phones", async () => {
    for (const [width, height] of [[740, 360], [568, 320], [390, 844], [320, 568]]) {
      await visitor.setViewportSize({ width, height });
      await visitor.goto("/");
      await visitor.click(".menu-toggle");
      const links = visitor.locator(".nav-links a");
      assert.equal(await links.count(), 7);
      for (const link of await links.all()) {
        await link.scrollIntoViewIfNeeded();
        assert.ok(await link.evaluate(el => {
          const b = el.getBoundingClientRect();
          return b.top >= 0 && b.bottom <= innerHeight && el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        }), width + " " + await link.innerText());
      }
      await visitor.click('nav a[href="admin.html"]');
      await visitor.locator("#login-context").waitFor();
      assert.match(await visitor.innerText("#login-context"), /staff and administrators/i);
    }
  });

  await check("R6", "Sign-up returns to the chosen event and only Register reserves the seat", async () => {
    await guest.goto("/events.html");
    await guest.locator(".ev-card").first().waitFor();
    await guest.fill("#event-search", "Bayan Lepas");
    const card = guest.locator(".ev-card");
    const id = await card.getAttribute("data-event");
    const title = await card.locator("h3").innerText();
    await card.locator("a").click();
    await guest.locator("#login-context").waitFor();
    assert.equal(new URL(guest.url()).searchParams.get("eventId"), id);
    await guest.click("#signup-toggle");
    await guest.fill("#signup-name", "Test Attendee");
    await guest.fill("#login-email", "attendee@example.test");
    await guest.fill("#login-password", "SampleTest123!");
    await guest.click("#login-submit");
    await guest.locator(`[data-register="${id}"]`).waitFor();
    assert.equal(await card.count(), 1);
    assert.equal(await guest.inputValue("#event-filter"), "selected");
    assert.equal(await card.locator("h3").innerText(), title);
    assert.equal(await guest.locator("[data-ticket]").count(), 0);
    await guest.click(`[data-register="${id}"]`);
    await guest.locator("#ticket-qr").waitFor();
    await assertText(guest, "#pass-title", title);
    await guest.click("#ticket-close");
    await guest.reload();
    await guest.locator(`[data-ticket="${id}"]`).waitFor();
  });

  await check("R7", "A participant gets clear guidance at protected links and can open My e-passes", async () => {
    for (const destination of ["admin", "operations"]) {
      await guest.goto("/" + destination + ".html");
      await guest.locator("#event-access").waitFor();
      assert.equal(new URL(guest.url()).searchParams.get("access"), destination);
      assert.match(await guest.innerText("#event-access"), /participant/i);
      assert.equal(await guest.locator("#ad-list, #op-error").count(), 0);
    }
    await guest.click('nav a[href="events.html?view=mine"]');
    await guest.locator(".ev-card [data-ticket]").waitFor();
    assert.equal(await guest.inputValue("#event-filter"), "mine");
    assert.equal(await guest.locator(".ev-card").count(), 1);
    await guest.click("#events-logout");
    await guest.locator("#events-login").waitFor();
    await checkRedirect(guest);
    await guest.fill("#login-email", "attendee@example.test");
    await guest.fill("#login-password", "SampleTest123!");
    await guest.click("#login-submit");
    await guest.locator("#event-access").waitFor();
    assert.match(await guest.innerText("#event-access"), /staff and administrators/i);
    assert.equal(new URL(guest.url()).searchParams.get("access"), "admin");
  });

  await check("R8", "Existing participants return to the right session after signing in", async () => {
    await visitor.goto("/events.html");
    await visitor.locator(".ev-card").first().waitFor();
    await visitor.fill("#event-search", "George Town");
    const id = await visitor.locator(".ev-card").getAttribute("data-event");
    await visitor.click(".ev-card a");
    await visitor.fill("#login-email", "attendee@example.test");
    await visitor.fill("#login-password", "SampleTest123!");
    await visitor.click("#login-submit");
    await visitor.locator(`[data-register="${id}"]`).waitFor();
    assert.equal(await visitor.locator(".ev-card").count(), 1);
    await visitor.goto("/events.html?eventId=999999");
    await visitor.locator("#event-message").waitFor();
    assert.match(await visitor.innerText("#event-message"), /unavailable/i);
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
    assert.equal(passed, 20);
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      server.close();
      server.closeAllConnections();
      console.log(`${passed}/20 local browser scenarios passed`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
