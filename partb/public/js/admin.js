/* Administrator workspace (Part B: authenticated, database-backed). */
(() => {
  "use strict";
  const { get, patch, post, escapeHTML, dateTimeLabel } = window.MC;
  const $ = (id) => document.getElementById(id);

  const state = {
    user: null,
    selected: null,
    queue: [],
    filters: { q: "", status: "", area: "", category: "" },
    saving: false,
  };

  const STATUSES = ["Submitted", "In Progress", "Responded"];

  function showError(message) {
    const box = $("ad-error");
    if (!box) return;
    box.textContent = message || "";
    box.hidden = !message;
  }

  function injectSessionBar() {
    const heading = document.querySelector(".page-heading");
    if (!heading || !state.user) return;
    const bar = document.createElement("div");
    bar.className = "ad-session-bar";
    bar.style.cssText = "display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:14px;font-size:13px;color:#475569";
    bar.innerHTML = `<span>Signed in as <strong>${escapeHTML(state.user.name)}</strong> · ${escapeHTML(state.user.role)}</span>
      <button type="button" class="button button-quiet" id="ad-logout">Sign out</button>`;
    heading.appendChild(bar);
    $("ad-logout").addEventListener("click", async () => {
      try {
        await post("/api/auth/logout", {});
      } finally {
        location.assign("/login.html");
      }
    });
  }

  async function loadStats() {
    const stats = await get("/api/stats");
    $("ad-count-all").textContent = stats.total;
    $("ad-count-submitted").textContent = stats.Submitted;
    $("ad-count-progress").textContent = stats["In Progress"];
    $("ad-count-responded").textContent = stats.Responded;
  }

  function fillSelect(select, entries, placeholder) {
    if (!select) return;
    select.replaceChildren(new Option(placeholder, ""));
    entries.forEach(([value, label]) => select.append(new Option(label, value)));
  }

  async function loadMeta() {
    const meta = await get("/api/meta");
    fillSelect($("ad-status"), STATUSES.map((s) => [s, s]), "All statuses");
    fillSelect($("ad-area"), Object.entries(meta.areas), "All areas");
    fillSelect($("ad-category"), meta.categories.map((c) => [c, c]), "All categories");

    const next = $("ad-next-status");
    if (next) {
      next.replaceChildren(new Option("Choose a status", ""));
      STATUSES.forEach((s) => next.append(new Option(s, s)));
    }
  }

  function queueRow(record) {
    return `
    <button type="button" class="ad-row" data-reference="${escapeHTML(record.id)}" aria-pressed="${state.selected === record.id}">
      <span class="ad-row-top">
        <span class="ad-row-ref">${escapeHTML(record.id)}</span>
        <span class="mc-status" data-status="${escapeHTML(record.status)}">${escapeHTML(record.status)}</span>
      </span>
      <strong>${escapeHTML(record.title)}</strong>
      <small>${escapeHTML(record.category)} · ${escapeHTML(record.areaLabel)} · ${escapeHTML(dateTimeLabel(record.createdAt))}</small>
    </button>`;
  }

  async function loadQueue() {
    const params = new URLSearchParams();
    Object.entries(state.filters).forEach(([key, value]) => {
      if (value) params.set(key, value);
    });
    const items = await get(`/api/feedback?${params.toString()}`);
    state.queue = items;
    $("ad-list").innerHTML = items.map(queueRow).join("");
    $("ad-empty").hidden = items.length !== 0;
    $("ad-queue-count").textContent = `${items.length} report${items.length === 1 ? "" : "s"}`;
    $("ad-results").textContent = `${items.length} of ${items.length} reports shown`;
    document.querySelectorAll("#ad-list .ad-row").forEach((button) => {
      button.addEventListener("click", () => openRecord(button.dataset.reference));
    });
  }

  function renderHistory(record) {
    $("ad-history").innerHTML = record.history.map((entry) => `
      <li>
        <h4>${escapeHTML(entry.status)}</h4>
        <time datetime="${escapeHTML(entry.at)}">${escapeHTML(dateTimeLabel(entry.at))}</time>
        <p>${escapeHTML(entry.note)}</p>
        <small>${escapeHTML(entry.actor)}</small>
      </li>`).join("");
  }

  async function openRecord(reference) {
    try {
      const record = await get(`/api/feedback/${encodeURIComponent(reference)}`);
      state.selected = record.id;

      $("ad-detail-empty").hidden = true;
      $("ad-detail-body").hidden = false;
      $("ad-reference").textContent = `FEEDBACK · ${record.id}`;
      $("ad-detail-title").textContent = record.title;
      const status = $("ad-current-status");
      status.textContent = record.status;
      status.dataset.status = record.status;
      $("ad-detail-meta").textContent =
        `${record.category} · ${record.areaLabel} · Submitted ${dateTimeLabel(record.createdAt)} · ${record.location}`;
      $("ad-description").textContent = record.description;

      const photo = $("ad-photo");
      if (photo) {
        photo.hidden = !record.photo;
        if (record.photo) {
          $("ad-photo-image").src = record.photo.dataUrl;
          $("ad-photo-name").textContent = record.photo.name;
        }
      }
      $("ad-public-link").href = `tracking.html?reference=${encodeURIComponent(record.id)}`;
      renderHistory(record);

      const form = $("ad-update-form");
      form.reset();
      $("ad-note-count").textContent = "0 / 1,500";
      $("ad-update-error").hidden = true;
      $("ad-update-success").hidden = true;
      $("ad-detail").focus();
      document.querySelectorAll("#ad-list .ad-row").forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.reference === record.id));
      });
    } catch (error) {
      showError(error.message);
    }
  }

  async function saveUpdate(event) {
    event.preventDefault();
    if (state.saving || !state.selected) return;
    const status = $("ad-next-status").value;
    const note = $("ad-note").value.trim();
    const error = $("ad-update-error");

    if (!status || !note) {
      error.textContent = "Choose a new status and write a response.";
      error.hidden = false;
      return;
    }
    error.hidden = true;

    const button = $("ad-save");
    state.saving = true;
    button.disabled = true;
    button.textContent = "Saving…";

    try {
      await patch(`/api/feedback/${encodeURIComponent(state.selected)}`, { status, note });
      await Promise.all([loadStats(), loadQueue()]);
      await openRecord(state.selected);
      const box = $("ad-update-success");
      box.textContent = "Status saved. The public tracking page shows this update immediately.";
      box.hidden = false;
    } catch (err) {
      if (err.fields) {
        error.textContent = Object.values(err.fields).join(" ");
      } else {
        error.textContent = err.message;
      }
      error.hidden = false;
    } finally {
      state.saving = false;
      button.disabled = false;
      button.textContent = "Save status update →";
    }
  }

  function setupFilters() {
    const mapping = { "ad-search": "q", "ad-status": "status", "ad-area": "area", "ad-category": "category" };
    let timer = null;
    Object.entries(mapping).forEach(([id, key]) => {
      const el = $(id);
      if (!el) return;
      const handler = () => {
        state.filters[key] = el.value.trim();
        clearTimeout(timer);
        timer = setTimeout(() => loadQueue().catch((e) => showError(e.message)), 200);
      };
      el.addEventListener(id === "ad-search" ? "input" : "change", handler);
    });
    const reset = $("ad-reset");
    if (reset) {
      reset.addEventListener("click", () => {
        Object.keys(mapping).forEach((id) => { if ($(id)) $(id).value = ""; });
        state.filters = { q: "", status: "", area: "", category: "" };
        loadQueue().catch((e) => showError(e.message));
      });
    }
    const emptyReset = $("ad-empty-reset");
    if (emptyReset) emptyReset.addEventListener("click", () => reset && reset.click());
  }

  function setupTabs() {
    const tabs = [
      [$("ad-tab-feedback"), $("ad-panel-feedback")],
      [$("ad-tab-announcements"), $("ad-panel-announcements")],
    ];
    tabs.forEach(([tab, panel], index) => {
      if (!tab || !panel) return;
      tab.addEventListener("click", () => {
        tabs.forEach(([otherTab, otherPanel], i) => {
          otherTab.setAttribute("aria-selected", String(i === index));
          otherTab.tabIndex = i === index ? 0 : -1;
          otherPanel.hidden = i !== index;
        });
        if (index === 1) loadAnnouncements().catch((e) => showError(e.message));
      });
    });
  }

  async function loadAnnouncements() {
    const items = await get("/api/announcements");
    const container = $("ad-announcements");
    if (!container) return;
    $("ad-announcement-count").textContent = `${items.length} notice${items.length === 1 ? "" : "s"}`;
    $("ad-announcement-results").textContent = `${items.length} published notices`;
    container.innerHTML = items.map((item) => `
      <article class="ad-notice">
        <div class="ad-notice-head">
          <span class="tag">${escapeHTML(item.type)}</span>
          <span class="ad-notice-ref">${escapeHTML(item.id)}</span>
        </div>
        <h3>${escapeHTML(item.title)}</h3>
        <p>${escapeHTML(item.impact)}</p>
        <small>${escapeHTML(item.areaLabel)} · ${escapeHTML(item.startDate)} → ${escapeHTML(item.endDate)}</small>
      </article>`).join("");
  }

  async function init() {
    try {
      const { user } = await get("/api/auth/me");
      if (!user) {
        location.assign(`/login.html?next=${encodeURIComponent("/admin.html")}`);
        return;
      }
      state.user = user;
      injectSessionBar();
      await loadMeta();
      await Promise.all([loadStats(), loadQueue()]);
      setupFilters();
      const requested = new URLSearchParams(location.search).get("reference");
      if (requested) await openRecord(requested.toUpperCase());
      setupTabs();
      const form = $("ad-update-form");
      if (form) form.addEventListener("submit", saveUpdate);
      const note = $("ad-note");
      if (note) note.addEventListener("input", () => {
        $("ad-note-count").textContent = `${note.value.length.toLocaleString("en-MY")} / 1,500`;
      });
    } catch (error) {
      showError(error.message);
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
