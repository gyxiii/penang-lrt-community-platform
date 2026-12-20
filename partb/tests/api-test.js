"use strict";
/* Dependency-free API tests against a running server (npm start). */
const BASE = process.env.BASE_URL || "http://127.0.0.1:8100";

let cookieJar = {};
function cookieHeader() {
  return Object.entries(cookieJar).map(([k, v]) => `${k}=${v}`).join("; ");
}
function storeCookies(response) {
  const raw = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  raw.forEach((line) => {
    const [pair] = line.split(";");
    const i = pair.indexOf("=");
    if (i > 0) cookieJar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  });
}
async function call(method, path, body, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(Object.keys(cookieJar).length ? { Cookie: cookieHeader() } : {}),
      Origin: BASE,
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  storeCookies(res);
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* html */ }
  return { status: res.status, json, text, headers: res.headers };
}

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, result: ok ? "PASS" : "FAIL", detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

(async () => {
  // 1. page load issues a CSRF cookie
  const home = await call("GET", "/");
  const token = cookieJar.mc_csrf;
  check("Homepage loads and issues a CSRF cookie", home.status === 200 && Boolean(token), `status ${home.status}`);

  // 2. anonymous feedback is rejected without the CSRF header
  const noCsrf = await call("POST", "/api/feedback", {
    title: "No token attempt", category: "Noise", area: "gelugor",
    location: "Sample walkway", description: "This request should be rejected by the CSRF check.",
  });
  check("Feedback rejected without CSRF token", noCsrf.status === 403, `status ${noCsrf.status}`);

  // 3. valid submission
  const created = await call("POST", "/api/feedback", {
    title: "API test report", category: "Noise", area: "gelugor",
    location: "Sample walkway near the site",
    description: "Validation test for the Part B submission endpoint.",
  }, { "X-CSRF-Token": token });
  const reference = created.json && created.json.reference;
  check("Valid feedback is stored with a reference", created.status === 201 && /^MC-FB-[A-Z0-9]{6}$/.test(reference || ""), `${created.status} ${reference}`);
  check("New feedback starts as Submitted", created.json && created.json.status === "Submitted");

  // 4. unknown reference
  const missing = await call("GET", "/api/feedback/MC-FB-ZZZZZZ");
  check("Unknown reference returns 404", missing.status === 404, `status ${missing.status}`);

  // 5. public tracking of the new record
  const tracked = await call("GET", `/api/feedback/${reference}`);
  check("Tracking returns the saved record", tracked.status === 200 && tracked.json.id === reference);

  // 6. staff endpoints are protected
  const queue = await call("GET", "/api/feedback");
  check("Feedback queue requires staff session", queue.status === 403, `status ${queue.status}`);
  const adminPage = await call("GET", "/admin.html");
  check("Admin page redirects anonymous visitors", adminPage.status === 302, `status ${adminPage.status}`);

  // 7. login
  const login = await call("POST", "/api/auth/login", { email: "staff@mutiara.local", password: "Staff123!" }, { "X-CSRF-Token": token });
  check("Staff can sign in", login.status === 200 && login.json.user.role === "staff", `status ${login.status}`);
  const sessionToken = login.json && login.json.csrfToken;

  // 8. wrong password
  const bad = await call("POST", "/api/auth/login", { email: "staff@mutiara.local", password: "WrongPassword1" }, { "X-CSRF-Token": sessionToken });
  check("Wrong password is rejected", bad.status === 401, `status ${bad.status}`);

  // 9. protected reads with the session
  const queue2 = await call("GET", "/api/feedback");
  check("Staff can read the queue", queue2.status === 200 && Array.isArray(queue2.json), `status ${queue2.status}`);
  const stats = await call("GET", "/api/stats");
  check("Stats return per-status counts", stats.status === 200 && typeof stats.json.total === "number", `total ${stats.json && stats.json.total}`);

  // 10. status update requires CSRF
  const patchNoCsrf = await call("PATCH", `/api/feedback/${reference}`, { status: "In Progress", note: "Reviewing." });
  check("Status update rejected without CSRF", patchNoCsrf.status === 403, `status ${patchNoCsrf.status}`);
  const patch = await call("PATCH", `/api/feedback/${reference}`, { status: "In Progress", note: "The example team is reviewing this report." }, { "X-CSRF-Token": sessionToken });
  check("Staff status update appends history", patch.status === 200 && patch.json.history.length >= 2, `status ${patch.status}`);

  // 11. tracking reflects the staff update
  const after = await call("GET", `/api/feedback/${reference}`);
  check("Public tracking shows the new status", after.json && after.json.status === "In Progress");

  // 12. validation
  const invalid = await call("POST", "/api/feedback", { title: "x", category: "Nope", area: "nowhere", location: "a", description: "short" }, { "X-CSRF-Token": sessionToken });
  check("Invalid feedback returns field errors", invalid.status === 422 && invalid.json.fields && invalid.json.fields.title, `status ${invalid.status}`);

  // 13. logout
  const out = await call("POST", "/api/auth/logout", null, { "X-CSRF-Token": sessionToken });
  const queue3 = await call("GET", "/api/feedback");
  check("Logout invalidates the session", out.status === 200 && queue3.status === 403, `logout ${out.status}, queue ${queue3.status}`);

  const failed = results.filter((r) => r.result === "FAIL");
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((error) => {
  console.error("Test run failed:", error);
  process.exit(1);
});
