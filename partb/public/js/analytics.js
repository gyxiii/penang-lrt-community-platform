/* Staff event reports. All figures and downloads come from the same server query. */
(() => {
  "use strict";
  const panel = document.getElementById("event-analytics");
  if (!panel) return;
  const { get, escapeHTML, dateTimeLabel } = window.MC;
  panel.classList.add("mc-feedback-panel");
  panel.setAttribute("aria-labelledby", "analytics-title");
  panel.innerHTML = `
    <div class="mc-panel-heading">
      <div>
        <p class="eyebrow">EVENT ANALYTICS</p>
        <h2 id="analytics-title">Attendance and task progress</h2>
      </div>
      <div class="analytics-actions">
        <button type="button" id="analytics-refresh" class="button button-quiet">Refresh</button>
        <a id="analytics-csv" class="button button-secondary" download hidden>Download CSV</a>
        <a id="analytics-pdf" class="button button-primary" download hidden>Download PDF</a>
      </div>
    </div>
    <div class="analytics-filter">
      <label class="field">Event to display and export
        <select id="analytics-event"><option value="">All events</option></select>
      </label>
      <p id="analytics-status" role="status"></p>
    </div>
    <div id="analytics-results"></div>`;

  const filter = panel.querySelector("#analytics-event");
  const state = panel.querySelector("#analytics-status");
  const results = panel.querySelector("#analytics-results");
  const downloads = panel.querySelectorAll("a[download]");

  function metrics(row) {
    const groups = [
      ["Registrations", row.registered, row.capacity, "seats", row.registrationRate],
      ["Attendance", row.attended, row.registered, "registered", row.attendanceRate],
      ["Tasks completed", row.completed, row.tasks, "tasks", row.completionRate],
    ];
    return `<dl class="analytics-metrics">${groups.map(([label, count, total, units, rate]) => `
      <div><dt>${label}</dt>
        <dd><strong>${count}</strong> of ${total} ${units}
          <span>${rate === null ? "N/A" : rate + "%"}</span>
          <progress aria-hidden="true" value="${rate || 0}" max="100"></progress>
        </dd>
      </div>`).join("")}</dl>`;
  }

  function render(data) {
    const { events, generatedAt, totals } = data;
    const selected = filter.value;
    if (!selected) {
      filter.replaceChildren(new Option("All events", ""));
      for (const e of events) filter.add(new Option(`#${e.id} · ${e.title}`, String(e.id)));
    }
    results.innerHTML = !events.length ? "<p>No events have been created yet.</p>" : `
      ${!selected ? `<div class="analytics-total"><h3>All events</h3>${metrics(totals)}</div>` : ""}
      ${events.map(e => `<article class="analytics-event">
        <p>#${e.id} &nbsp; ${escapeHTML(dateTimeLabel(e.startsAt))}</p>
        <h3>${escapeHTML(e.title)}</h3>
        ${metrics(e)}
        <p>${e.underway} tasks in progress · ${e.todo} to do</p>
      </article>`).join("")}
      <p class="analytics-note">Rates show the share of seats booked, registered participants who checked in and tasks completed. N/A means there are no records to calculate a rate.</p>`;
    state.textContent = `${events.length} event${events.length === 1 ? "" : "s"} · Updated ${dateTimeLabel(generatedAt)}`;
  }

  let latest = 0;
  async function refresh() {
    const request = ++latest;
    const query = filter.value ? "?event=" + encodeURIComponent(filter.value) : "";
    state.textContent = "Loading event figures…";
    results.replaceChildren();
    downloads.forEach(a => { a.hidden = true; });
    try {
      const data = await get("/api/analytics" + query);
      if (request !== latest) return;
      render(data);
      downloads.forEach(a => {
        a.href = "/api/analytics/" + (a.id === "analytics-pdf" ? "pdf" : "csv") + query;
        a.hidden = false;
      });
    } catch (error) {
      if (request !== latest) return;
      if (error.status === 403) panel.hidden = true;
      else state.textContent = error.message || "Could not load event reports. Try refreshing.";
    }
  }

  filter.addEventListener("change", refresh);
  panel.querySelector("#analytics-refresh").addEventListener("click", refresh);
  window.addEventListener("operations-changed", refresh);
  refresh();
})();
