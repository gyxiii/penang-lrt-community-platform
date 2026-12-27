"use strict";
// Local browser checks with Playwright and a preinstalled browser. All requests stay on loopback.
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
  await noticeChecks(staff, visitor, browser, baseURL);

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
      assert.equal(await links.count(), 6);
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

  await check("R6", "All five community services are linked and only staff can sign in", async () => {
    await guest.goto("/");
    assert.deepEqual(await guest.locator(".feature-card").evaluateAll(links => links.map(a => a.getAttribute("href"))),
      ["announcements.html", "map.html", "feedback.html", "tracking.html", "admin.html"]);
    for (const width of [320, 390, 761, 900, 1280]) {
      await guest.setViewportSize({ width, height: 900 });
      const fits = await guest.locator(".hero-visual").evaluate(visual => {
        const bounds = visual.getBoundingClientRect();
        const cards = Array.from(visual.querySelectorAll(".visual-card"), el => el.getBoundingClientRect());
        const caption = visual.querySelector(".visual-caption").getBoundingClientRect();
        return document.documentElement.scrollWidth <= innerWidth && cards.length === 2 &&
          cards.every(r => r.left >= bounds.left && r.right <= bounds.right) &&
          cards[0].bottom <= cards[1].top && cards[1].bottom <= caption.top;
      });
      assert.ok(fits, "Homepage cards must fit without clipping at " + width + "px");
    }
    await guest.click('.hero-actions [href="map.html"]');
    await guest.locator("#map-results [data-site]").first().waitFor();
    await checkRedirect(guest);
    assert.equal(await guest.locator("#signup-toggle, #signup-name, a[href*='events.html']").count(), 0);
  });

  await check("R7", "An invalid photo does not block a corrected report", async () => {
    await guest.goto("/feedback.html");
    await guest.setInputFiles("#feedback-photo", { name: "bad.txt", mimeType: "text/plain", buffer: Buffer.from("invalid") });
    await guest.locator("#photo-error").waitFor();
    await guest.fill("#feedback-title", "Missing signs");
    await guest.selectOption("#feedback-area", "gelugor");
    await guest.selectOption("#feedback-category", "Road access");
    await guest.fill("#feedback-location", "North entrance");
    await guest.fill("#feedback-description", "There is no sign for the new footpath.");
    await guest.click("#submit-feedback");
    await guest.locator("#receipt-reference").waitFor();
    assert.match(await guest.inputValue("#receipt-reference"), /^MC-FB-/);
  });

  await check("R8", "Staff dashboard keeps the feedback queue and notice publisher", async () => {
    await staff.goto("/admin.html");
    await staff.locator("#ad-list [data-reference]").first().waitFor();
    assert.equal(await staff.isVisible("#ad-tab-users"), false);
    await staff.click("#ad-tab-announcements");
    await staff.click("#ad-publisher summary");
    await staff.locator("#ad-notice-form").waitFor();
    assert.equal(await staff.locator('a[href*="events.html"],a[href*="operations.html"]').count(), 0);
  });
}

async function noticeChecks(staff, visitor, browser, baseURL) {
  const title = "Gelugor North walkway diversion";
  const revised = "Gelugor North crossing update";
  const card = staff.locator(".ad-notice").filter({ hasText: title });
  let id;

  await check("N1", "Publishing still works and cancelling an edit preserves the original notice", async () => {
    await staff.fill("#ad-notice-title", title);
    await staff.selectOption("#ad-notice-type", "Pedestrian access");
    await staff.selectOption("#ad-notice-area", "gelugor");
    await staff.selectOption("#ad-notice-location", "CS-GE-01");
    await staff.fill("#ad-start-date", "2026-12-27");
    await staff.fill("#ad-end-date", "2027-01-03");
    await staff.fill("#ad-impact", "A temporary diversion affects pedestrians.");
    await staff.fill("#ad-access", "Use the north entrance.");
    await staff.click("#ad-publish");
    await staff.locator("#ad-notice-success").filter({ hasText: "Published" }).waitFor();
    id = await card.getAttribute("data-notice-id");
    assert.ok(id.startsWith("MC-"));
    await card.locator('[data-action="edit"]').click();
    assert.equal(await staff.inputValue("#ad-notice-title"), title);
    assert.equal(await staff.inputValue("#ad-notice-location"), "CS-GE-01");
    assert.equal(await staff.inputValue("#ad-end-date"), "2027-01-03");
    await staff.fill("#ad-notice-title", "Discard this edit");
    await staff.click("#ad-notice-cancel");
    await assertText(staff, "#ad-publisher summary", "Publish an announcement");
    assert.equal(await staff.inputValue("#ad-notice-title"), "");
    await visitor.goto("/announcement-detail.html?id=" + id);
    await assertText(visitor, "#announcement-detail h1", title);
  });

  const selected = staff.locator(`[data-notice-id="${id}"]`);
  await check("N2", "An edit keeps the ID and filters, updates the public page and links a new marker", async () => {
    await staff.fill("#ad-announcement-search", id);
    await staff.locator("#ad-announcement-results").filter({ hasText: /^1 matching/ }).waitFor();
    await selected.locator('[data-action="edit"]').click();
    await staff.fill("#ad-notice-title", revised);
    await staff.selectOption("#ad-notice-location", "new");
    await staff.fill("#ad-location-name", "Gelugor North Crossing");
    await staff.fill("#ad-lat", "5.365");
    await staff.fill("#ad-lng", "100.310");
    await staff.fill("#ad-access", "Use the marked entrance to the east.");
    await staff.click("#ad-publish");
    await staff.locator("#ad-notice-success").filter({ hasText: "Updated " + id }).waitFor();
    await selected.locator("h3").filter({ hasText: revised }).waitFor();
    assert.equal(await staff.inputValue("#ad-announcement-search"), id);
    await visitor.reload();
    await assertText(visitor, "#announcement-detail h1", revised);
    await visitor.click("#view-impact-map");
    await assertText(visitor, "#map-detail h2", "Gelugor North Crossing");
    await assertText(visitor, "#map-detail h3", revised);
    assert.match(await visitor.innerText("#map-detail"), /5\.365000, 100\.310000/);
    assert.match(await visitor.innerText("#map-detail"), /marked entrance to the east/);
    assert.equal(new URL(visitor.url()).searchParams.get("notice"), id);
  });

  await check("N3", "Mobile edit preserves the new site and cancelling deletion keeps the record", async () => {
    await staff.setViewportSize({ width: 320, height: 720 });
    await selected.locator('[data-action="edit"]').click();
    await staff.locator("#ad-notice-location option:checked").filter({ hasText: "Gelugor North Crossing" }).waitFor({ state: "attached" });
    await staff.fill("#ad-impact", "The pedestrian diversion now starts at the bus stop.");
    await staff.click("#ad-publish");
    await selected.locator("p").filter({ hasText: "bus stop" }).waitFor();
    await selected.locator('[data-action="delete"]').click();
    await assertText(staff, "#ad-delete-notice", revised + " · " + id);
    assert.ok(await staff.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await staff.evaluate(() => document.activeElement.id), "ad-delete-cancel");
    await staff.click("#ad-delete-cancel");
    await visitor.reload();
    await assertText(visitor, "#map-detail h2", "Gelugor North Crossing");
    assert.match(await visitor.innerText("#map-detail"), /bus stop/);
  });

  await check("N4", "Deleting removes the public detail and unused marker while keeping the other sites", async () => {
    await selected.locator('[data-action="delete"]').click();
    await staff.click("#ad-delete-confirm");
    await staff.locator("#ad-notice-success").filter({ hasText: "Deleted " + id }).waitFor();
    await staff.locator("#ad-announcement-empty").waitFor();
    assert.equal(await selected.count(), 0);
    await visitor.reload();
    await visitor.locator("#map-results [data-site]").first().waitFor();
    assert.doesNotMatch(await visitor.innerText("#map-results"), /Gelugor North Crossing/);
    assert.ok(await visitor.isVisible('#map-results [data-site="CS-GE-01"]'));
    await visitor.goto("/announcement-detail.html?id=" + id);
    await assertText(visitor, "#announcement-detail h1", "Announcement not found");
    await staff.click("#ad-announcement-reset");
    await staff.locator(".ad-notice").first().waitFor();
    await staff.setViewportSize({ width: 1400, height: 900 });
  });

  await check("N5", "Stale edits and deletions preserve a second officer's changes", async () => {
    const admin = await newPage(browser, baseURL, 1366);
    await checkRedirect(admin);
    await admin.fill("#login-email", "admin@mutiara.local");
    await admin.fill("#login-password", "Admin123!");
    await admin.click("#login-submit");
    await admin.click("#ad-tab-announcements");
    const target = '[data-notice-id="MC-DEMO-002"]';
    const latest = "Revised pedestrian route";
    await staff.click(target + ' [data-action="edit"]');
    await staff.fill("#ad-notice-title", "Unsaved staff revision");
    await admin.click(target + ' [data-action="edit"]');
    await admin.fill("#ad-notice-title", latest);
    await admin.click("#ad-publish");
    await admin.locator(target + " h3").filter({ hasText: latest }).waitFor();
    await staff.click("#ad-publish");
    await staff.locator("#ad-notice-error").filter({ hasText: "notice has changed" }).waitFor();
    assert.equal(await staff.inputValue("#ad-notice-title"), "Unsaved staff revision");
    await staff.locator(target + " h3").filter({ hasText: latest }).waitFor();
    await staff.click("#ad-notice-cancel");
    await staff.click(target + ' [data-action="delete"]');
    await admin.click(target + ' [data-action="edit"]');
    await admin.fill("#ad-notice-title", "Signed crossing by the station");
    await admin.click("#ad-publish");
    await admin.locator(target + " h3").filter({ hasText: "Signed crossing" }).waitFor();
    await staff.click("#ad-delete-confirm");
    await staff.locator("#ad-notice-action-error").filter({ hasText: "notice has changed" }).waitFor();
    await staff.locator(target + " h3").filter({ hasText: "Signed crossing" }).waitFor();
    await visitor.goto("/announcement-detail.html?id=MC-DEMO-002");
    await assertText(visitor, "#announcement-detail h1", "Signed crossing by the station");
    await admin.context().close();
  });

  await check("N6", "Text edits do not add a marker to a notice created without coordinates", async () => {
    const unlinked = await staff.evaluate(() => window.MC.post("/api/announcements", {
      title: "Walkway information", area: "gelugor", type: "Pedestrian access",
      startDate: "2026-12-27", endDate: "2027-01-03", impact: "A route is changing.", access: "Follow signs."
    }));
    await staff.fill("#ad-announcement-search", unlinked.id);
    const row = staff.locator(`[data-notice-id="${unlinked.id}"]`);
    await row.locator('[data-action="edit"]').click();
    await staff.fill("#ad-notice-title", "Updated walkway information");
    await staff.click("#ad-publish");
    await row.locator("h3").filter({ hasText: "Updated walkway information" }).waitFor();
    assert.equal(await staff.locator('#ad-notice-success a[href^="map.html"]').count(), 0);
    const result = await visitor.evaluate(id => window.MC.get("/api/announcements/" + id), unlinked.id);
    assert.equal(result.locationId, null);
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
    assert.equal(passed, 26);
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      server.close();
      server.closeAllConnections();
      console.log(`${passed}/26 local browser scenarios passed`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
