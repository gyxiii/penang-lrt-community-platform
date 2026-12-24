"use strict";
// Live demonstration rehearsal against an isolated, in-memory site. No public data is used.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
Object.assign(process.env, {
  NODE_ENV: "test", DB_FILE: ":memory:", HOST: "127.0.0.1", PORT: "0",
  SECURE_COOKIE: "0", TRUST_HTTPS_PROXY: "0", SESSION_HOURS: "1", IDLE_MINUTES: "30",
  ADMIN_PASSWORD: "", STAFF_PASSWORD: "",
});
const server = require("../server");
const evidence = process.env.UAT_EVIDENCE_DIR;
const errors = [];
let browser;
let baseURL;
let passed = 0;
const check = (name, result) => {
  assert.ok(result, name);
  assert.deepEqual(errors, []);
  console.log("PASS  " + name);
  passed++;
};
async function windowFor(width) {
  const ctx = await browser.newContext({
    baseURL, viewport: { width, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block",
  });
  ctx.setDefaultTimeout(8000);
  await ctx.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push(e.message));
  return page;
}
async function capture(page, name, selector) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, name + " overflows");
  if (!evidence) return;
  const file = path.join(evidence, name + ".png");
  if (selector) await page.locator(selector).screenshot({ path: file, animations: "disabled" });
  else {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
  }
}
async function login(page, role) {
  await page.goto("/login.html?next=operations.html");
  await page.fill("#login-email", role + "@mutiara.local");
  await page.fill("#login-password", role[0].toUpperCase() + role.slice(1) + "123!");
  await page.click("#login-submit");
  await page.waitForURL("**/operations.html");
  await page.locator("#op-identity").filter({ hasText: new RegExp(role, "i") }).waitFor();
}
async function run() {
  if (!server.listening) await once(server, "listening");
  baseURL = "http://127.0.0.1:" + server.address().port;
  if (evidence) fs.mkdirSync(evidence, { recursive: true });
  const channel = process.env.UAT_CHANNEL || (process.platform === "win32" ? "msedge" : undefined);
  browser = await chromium.launch({ headless: true, channel });
  const [participant, staff, reviewer] = await Promise.all([390, 1440, 1280].map(windowFor));
  await participant.goto("/");
  await participant.click(".menu-toggle");
  await participant.click('nav a[href="events.html"]');
  await participant.click("#events-login");
  await participant.click("#signup-toggle");
  await participant.fill("#signup-name", "Sample Resident");
  await participant.fill("#login-email", "resident@example.test");
  await participant.fill("#login-password", "Local-Participant-123");
  await participant.click("#login-submit");
  await participant.locator("#event-identity").filter({hasText:"participant"}).waitFor();
  check("Public signup creates a participant session", new URL(participant.url()).pathname === "/events.html");
  await login(staff, "staff");
  await staff.goto("/events.html#publish");
  const eventForm = staff.locator("#event-form");
  const localTime = (minutes) => new Date(Date.now() + (480 + minutes) * 60000).toISOString().slice(0, 16);
  const date = localTime(0).slice(0, 10);
  const title = "Gelugor pedestrian access workshop";
  const fields = { title, venue: "Community information centre", capacity: "25",
    startsAt: localTime(-5), endsAt: localTime(85),
    description: "Meet the project team to discuss access to bus stops and temporary footpaths." };
  for (const [name, value] of Object.entries(fields)) await eventForm.locator('[name="' + name + '"]').fill(value);
  await staff.click("#event-publish");
  await staff.locator("#event-message").filter({hasText:"Published"}).waitFor();
  await participant.click("#event-refresh");
  const item = participant.locator(".ev-card").filter({ hasText: title });
  await item.waitFor();
  const id = await item.getAttribute("data-event");
  check("A staff publication appears on the mobile portal", Boolean(id));
  await capture(staff, "01-events");
  await item.locator("[data-register]").click();
  await participant.locator("#ticket-qr").waitFor();
  const code = await participant.innerText("#ticket-token");
  const qr = await participant.locator("#ticket-qr").screenshot();
  check("Registration creates a personal QR pass", code.length === 32 && qr.length > 200);
  await capture(participant, "02-pass", "#event-ticket");
  await staff.click("#event-operations");
  await staff.selectOption("#op-event", id);
  await staff.setInputFiles("#qr-file", { name: "pass.png", mimeType: "image/png", buffer: qr });
  await staff.waitForFunction(token => document.querySelector("#checkin-token").value === token, code);
  assert.match(await staff.innerText("#checkin-window"), /Check-in window: .*MYT .*MYT/);
  check("Staff read the participant's actual on-screen QR image", await staff.inputValue("#checkin-token") === code);
  await staff.click("#checkin-submit");
  await staff.locator("#checkin-result").filter({hasText:"Checked in Sample Resident"}).waitFor();
  await participant.click("#ticket-refresh");
  await participant.locator(".ev-confirmation").filter({hasText:"Checked in"}).waitFor();
  check("Attendance synchronises between two independent sessions", await participant.locator("#ticket-qr").count() === 0);
  await capture(staff, "03-checkin", "#check-in");
  await staff.fill("#checkin-token", code);
  await staff.click("#checkin-submit");
  await staff.locator("#checkin-result").filter({hasText:"already"}).waitFor();
  check("A second check-in is rejected", true);
  await staff.click("#task-editor summary");
  await staff.fill("#task-title", "Place accessible entrance signs");
  await staff.selectOption("#task-category", "Logistics");
  await staff.selectOption("#task-assignee", {index:1});
  await staff.fill("#task-due", date);
  await staff.fill("#task-details", "Mark the route from the bus stop to the hall.");
  await staff.click("#task-create");
  const task = staff.locator(".op-task").filter({ hasText: "Place accessible entrance signs" });
  await task.locator("button[value=finish]").click();
  await staff.locator(".op-status").filter({hasText:"Completed"}).waitFor();
  check("Staff assignment and task completion work", await task.count() === 1);
  await capture(staff, "04-tasks", "#tasks");
  await login(reviewer, "reviewer");
  await reviewer.selectOption("#op-event", id);
  await reviewer.locator(".op-status").filter({hasText:"Completed"}).waitFor();
  check("Reviewer sees results without task editing or check-in", !await reviewer.isVisible("#checkin-submit") &&
    !await reviewer.isVisible("#task-editor") && !await reviewer.isVisible(".op-task form"));
  await reviewer.selectOption("#analytics-event", id);
  await reviewer.locator(".analytics-event h3").filter({hasText:title}).waitFor();
  const metrics = await reviewer.locator(".analytics-event .analytics-metrics strong").allInnerTexts();
  check("Analytics show one registration, one check-in and one completed task", metrics.join(",") === "1,1,1");
  await capture(reviewer, "05-analytics", "#event-analytics");
  for (const format of ["csv","pdf"]) {
    const pending = reviewer.waitForEvent("download");
    await reviewer.click("#analytics-" + format);
    const downloaded = await pending;
    const bytes = fs.readFileSync(await downloaded.path());
    check("Reviewer exports " + format.toUpperCase() + " for the selected event", format === "pdf"
      ? bytes.subarray(0,5).toString() === "%PDF-" : bytes.toString().includes(title) && bytes.toString().trim().split("\n").length === 2);
    if (evidence) fs.writeFileSync(path.join(evidence,"06-export." + format),bytes);
  }
  await participant.click("#ticket-close");
  await participant.goto("/operations.html");
  check("Participant has no direct access to the operations page", new URL(participant.url()).pathname === "/events.html");
  await participant.goto("/feedback.html");
  await participant.setInputFiles("#feedback-photo", {name: "bad.txt", mimeType: "text/plain", buffer: Buffer.from("invalid")});
  await participant.locator("#photo-error").waitFor();
  await participant.fill("#feedback-title","Missing signs");
  await participant.selectOption("#feedback-area", "gelugor");
  await participant.selectOption("#feedback-category", "Road access");
  await participant.fill("#feedback-location", "North entrance");
  await participant.fill("#feedback-description", "There is no sign for the new footpath.");
  await participant.click("#submit-feedback");
  await participant.locator("#receipt-reference").waitFor();
  check("An invalid photo can be removed without blocking submission", (await participant.inputValue("#receipt-reference")).startsWith("MC-FB-"));
  console.log(passed + " end-to-end event and recovery checks passed");
}
run().catch(error => { console.error(error, errors); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close();
  server.close();
  server.closeAllConnections();
});
