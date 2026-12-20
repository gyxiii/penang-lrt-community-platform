"use strict";

const PDFDocument = require("pdfkit");
const titleFont = require.resolve("@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff");

// Aggregate each relationship first: joining individual registrations to tasks
// would multiply both counts. No names, emails or ticket tokens are selected.
const reportQuery = `
  SELECT e.id, e.title, e.starts_at AS startsAt, e.capacity,
         COALESCE(r.registered, 0) AS registered, COALESCE(r.attended, 0) AS attended,
         COALESCE(t.tasks, 0) AS tasks, COALESCE(t.completed, 0) AS completed,
         COALESCE(t.underway, 0) AS underway
    FROM events e
    LEFT JOIN (
      SELECT event_id, COUNT(*) AS registered, COUNT(checked_in_at) AS attended
      FROM registrations GROUP BY event_id
    ) r ON r.event_id = e.id
    LEFT JOIN (
      SELECT event_id, COUNT(*) AS tasks, SUM(status = 'Completed') AS completed,
             SUM(status = 'In progress') AS underway
      FROM tasks GROUP BY event_id
    ) t ON t.event_id = e.id
    WHERE (? IS NULL OR e.id = ?)
    ORDER BY e.starts_at DESC, e.id DESC`;

const percent = (value, total) => total > 0 ? Math.round(1000 * value / total) / 10 : null;
function measures(row) {
  return {
    ...row,
    todo: row.tasks - row.completed - row.underway,
    registrationRate: percent(row.registered, row.capacity),
    attendanceRate: percent(row.attended, row.registered),
    completionRate: percent(row.completed, row.tasks),
  };
}

function report(db, eventId) {
  const events = db.prepare(reportQuery).all(eventId, eventId).map(measures);
  const totals = { capacity: 0, registered: 0, attended: 0, tasks: 0, completed: 0, underway: 0 };
  for (const row of events) {
    for (const key of Object.keys(totals)) totals[key] += row[key];
  }
  return { generatedAt: new Date().toISOString(), totals: measures(totals), events };
}

// Retain quotes, newlines and Unicode. Neutralise spreadsheet formulas in text fields.
function cell(value) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function csv({ events }) {
  const rows = [
    ["Event ID", "Event", "Starts at (ISO 8601)", "Capacity", "Registered", "Registration (%)",
      "Checked in", "Attendance (%)", "Tasks", "To do", "In progress", "Completed", "Completion (%)"],
    ...events.map(e => [e.id, e.title, e.startsAt, e.capacity, e.registered, e.registrationRate,
      e.attended, e.attendanceRate, e.tasks, e.todo, e.underway, e.completed, e.completionRate]),
  ];
  return "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

const timeMY = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short",
});
function pdf({ events, totals, generatedAt }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40, info: { Title: "MutiaraChat event report" } });
    const chunks = [];
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.registerFont("EventTitle", titleFont);
    const ink = "#152b3a", teal = "#116b70", muted = "#526977";
    const width = doc.page.width - 80;
    const label = (value, x, y, size = 10, color = ink, bold = false) =>
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor(color)
        .text(value, x, y, { lineBreak: false });
    let y, page = 0;
    function header() {
      if (page++) doc.addPage();
      label("MUTIARACHAT    /    EVENT OPERATIONS", 40, 40, 9, teal, true);
      label("Event report", 40, 60, 23, ink, true);
      label(timeMY.format(new Date(generatedAt)) + " MYT", 390, 67, 10, muted);
      label("Fictional coursework data     /     Rates without a denominator are shown as N/A.", 40, 772, 9, muted);
      label("Page " + page, 510, 772, 9, muted);
      y = 100;
    }

    function metrics(e, top) {
      const columns = [
        ["Seats booked", e.registered, e.capacity, e.registrationRate],
        ["Checked in", e.attended, e.registered, e.attendanceRate],
        ["Tasks completed", e.completed, e.tasks, e.completionRate],
      ];
      columns.forEach(([name, value, count, rate], i) => {
        const x = 40 + i * 176;
        label(name, x, top, 10, muted);
        label(`${value} / ${count}     ${rate === null ? "N/A" : rate + "%"}`, x, top + 15, 12, ink, true);
        doc.rect(x, top + 33, 150, 4).fill("#dce6e9");
        if (rate) doc.rect(x, top + 33, Math.min(rate, 100) * 1.5, 4).fill(teal);
      });
    }

    header();
    label(`Summary across ${events.length} event${events.length === 1 ? "" : "s"}`, 40, y, 12, teal, true);
    metrics(totals, y + 22);
    y += 80;
    if (!events.length) label("No events have been created yet.", 40, y, 11, muted);
    for (const e of events) {
      const font = /^[\x20-\x7e]+$/.test(e.title) ? "Helvetica-Bold" : "EventTitle";
      doc.font(font).fontSize(12);
      // Render uncommon characters missing from the embedded font as code points.
      const title = font === "Helvetica-Bold" ? e.title : Array.from(e.title.replace(/\s+/g, " "), ch => {
        const code = ch.codePointAt(0);
        return doc._font.font.hasGlyphForCodePoint(code) ? ch : `[U+${code.toString(16).toUpperCase()}]`;
      }).join("");
      const height = doc.heightOfString(title, { width });
      if (y + height + 98 > 755) header();
      doc.rect(40, y, width, 1).fill("#dce6e9");
      label(`#${e.id}     ${timeMY.format(new Date(e.startsAt))} MYT`, 40, y + 11, 9, muted);
      doc.font(font).fontSize(12).fillColor(ink).text(title, 40, y + 25, { width });
      y += height + 35;
      metrics(e, y);
      label(`Tasks in progress  ${e.underway}      To do  ${e.todo}`, 40, y + 46, 9, muted);
      y += 67;
    }
    doc.end();
  });
}

async function handleAnalytics({ db, session, method, pathname, url, res, json, fail, requireRole }) {
  if (!requireRole(session, ["staff", "admin", "reviewer"])) return fail(res, 403, "Event reporting access required.");
  if (method !== "GET") return fail(res, 405, "Method not allowed.");
  if (!["/api/analytics", "/api/analytics/csv", "/api/analytics/pdf"].includes(pathname)) {
    return fail(res, 404, "Unknown report format.");
  }
  const filters = [...url.searchParams.getAll("event"), ...url.searchParams.getAll("eventId")];
  const event = filters[0] ?? null;
  if (filters.length > 1 || (event !== null && (!/^[1-9]\d*$/.test(event) || !Number.isSafeInteger(Number(event))))) {
    return fail(res, 400, "Choose a valid event.");
  }
  const data = report(db, event === null ? null : Number(event));
  if (event !== null && !data.events.length) return fail(res, 404, "Event not found.");
  if (pathname === "/api/analytics") return json(res, 200, data);
  const format = pathname.split("/").pop();
  const file = format === "pdf" ? await pdf(data) : Buffer.from(csv(data));
  const dayMY = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kuala_Lumpur" }).format(new Date(data.generatedAt));
  res.writeHead(200, {
    "Content-Type": format === "pdf" ? "application/pdf" : "text/csv; charset=utf-8",
    "Content-Length": file.length,
    "Content-Disposition": `attachment; filename="mutiarachat-events-${event || "all"}-${dayMY}.${format}"`,
    "Cache-Control": "private, no-store",
  });
  res.end(file);
}

module.exports = { handleAnalytics };
