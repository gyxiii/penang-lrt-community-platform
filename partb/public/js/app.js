/* Public pages: announcements list, homepage latest notices and notice detail. */
(() => {
  "use strict";
  const { get, escapeHTML, dateLabel } = window.MC;

  const typeClass = (type) => (type === "Road access" ? "amber" : "");

  function card(item, filters = "") {
    const url = escapeHTML(`announcement-detail.html?id=${encodeURIComponent(item.id)}${filters ? "&" + filters : ""}`);
    const range = item.startDate === item.endDate ? dateLabel(item.startDate)
      : `${dateLabel(item.startDate)} – ${dateLabel(item.endDate)}`;
    return `
    <article class="announcement-card notice-card">
      <div class="notice-meta">
        <span class="tag ${typeClass(item.type)}">${escapeHTML(item.type)}</span>
        <span class="tag notice-phase">${escapeHTML(item.phase)}</span>
        <span class="notice-date">${escapeHTML(range)}</span>
      </div>
      <h3><a href="${url}">${escapeHTML(item.title)}</a></h3>
      <p>${escapeHTML(item.impact)}</p>
      <div class="notice-location">⌖ &nbsp;${escapeHTML(item.location || item.areaLabel)}</div>
      <div class="card-bottom">
        <span class="notice-date">Reference: ${escapeHTML(item.id)}</span>
        <a class="text-link" href="${url}">Read details →</a>
      </div>
    </article>`;
  }

  async function renderHome() {
    const target = document.getElementById("home-announcements");
    if (!target) return;
    try {
      const items = await get("/api/announcements");
      const live = items.filter(item => item.phase !== "Ended");
      target.innerHTML = live.slice(0, 3).map(item => card(item)).join("") ||
        '<p>No current or upcoming notices. <a class="text-link" href="announcements.html">Browse past notices →</a></p>';
    } catch (error) {
      target.innerHTML = `<p class="demo-banner">Announcements could not be loaded. ${escapeHTML(error.message)}</p>`;
    }
  }

  async function renderList() {
    const list = document.getElementById("announcement-list");
    if (!list) return;
    const search = document.getElementById("search-input");
    const area = document.getElementById("area-filter");
    const type = document.getElementById("type-filter");
    const archive = document.getElementById("include-ended");
    const initial = new URLSearchParams(location.search);
    search.value = initial.get("q") || "";
    for (const [select, key] of [[area, "area"], [type, "type"]]) {
      const value = initial.get(key);
      select.value = Array.from(select.options).some(option => option.value === value) ? value : "";
    }
    archive.checked = initial.get("ended") !== "hide";
    const count = document.getElementById("results-count");
    const empty = document.getElementById("empty-state");

    let timer = null;
    let latestRequest = 0;
    async function render() {
      clearTimeout(timer);
      const requestId = ++latestRequest;
      const params = new URLSearchParams();
      if (search.value.trim()) params.set("q", search.value.trim());
      if (area.value) params.set("area", area.value);
      if (type.value) params.set("type", type.value);
      const query = params.toString();
      if (!archive.checked) params.set("ended", "hide");
      const filters = params.toString();
      history.replaceState(null, "", location.pathname + (filters ? "?" + filters : ""));
      try {
        const notices = await get(`/api/announcements?${query}`);
        if (requestId !== latestRequest) return;
        const items = notices.filter(item => archive.checked || item.phase !== "Ended");
        list.innerHTML = items.map(item => card(item, filters)).join("");
        count.textContent = `${items.length} announcement${items.length === 1 ? "" : "s"} found`;
        empty.querySelector("h2").textContent = "No announcements found";
        empty.querySelector("p").textContent = "Try changing your search terms or filters.";
        empty.classList.toggle("hidden", items.length !== 0);
        list.classList.toggle("hidden", items.length === 0);
      } catch (error) {
        if (requestId !== latestRequest) return;
        list.classList.add("hidden");
        count.textContent = "Announcements could not be loaded.";
        empty.classList.remove("hidden");
        const heading = empty.querySelector("h2");
        if (heading) heading.textContent = "Could not load announcements";
        const detail = empty.querySelector("p");
        if (detail) detail.textContent = error.message;
      }
    }

    search.addEventListener("input", () => {
      latestRequest++;
      clearTimeout(timer);
      timer = setTimeout(render, 220);
    });
    [area, type, archive].forEach((el) => el.addEventListener("change", render));
    const reset = document.getElementById("reset-filters");
    if (reset) {
      reset.addEventListener("click", () => {
        search.value = "";
        area.value = "";
        type.value = "";
        archive.checked = true;
        render();
      });
    }
    render();
  }

  async function renderDetail() {
    const target = document.getElementById("announcement-detail");
    if (!target) return;
    const params = new URLSearchParams(location.search);
    const id = params.get("id");
    const filters = new URLSearchParams();
    for (const key of ["q", "area", "type", "ended"]) {
      if (params.get(key)) filters.set(key, params.get(key));
    }
    const back = "announcements.html" + (filters.size ? "?" + filters : "");
    document.querySelectorAll('a[href="announcements.html"]').forEach(link => { link.href = back; });
    if (!id) {
      target.innerHTML = `<article class="detail-article"><h1>No announcement selected</h1><p>Return to the announcement list and choose a notice.</p><a class="text-link" href="announcements.html">Back to announcements →</a></article>`;
      return;
    }
    try {
      const item = await get(`/api/announcements/${encodeURIComponent(id)}`);
      const mapLink = document.getElementById("view-impact-map");
      if (mapLink && item.locationId) {
        mapLink.href = `map.html?notice=${encodeURIComponent(item.id)}`;
        mapLink.classList.remove("hidden");
      }
      target.innerHTML = `
      <article class="detail-article">
        <div class="notice-meta">
          <span class="tag ${typeClass(item.type)}">${escapeHTML(item.type)}</span>
          <span class="tag">DEMONSTRATION DATA</span>
          <span class="tag notice-phase">${escapeHTML(item.phase)}</span>
        </div>
        <p class="eyebrow">CONSTRUCTION NOTICE · ${escapeHTML(item.id)}</p>
        <h1>${escapeHTML(item.title)}</h1>
        <div class="detail-info-grid">
          <div class="info-box"><span>Location</span><strong>${escapeHTML(item.location || item.areaLabel)}</strong></div>
          <div class="info-box"><span>Start date</span><strong>${escapeHTML(dateLabel(item.startDate))}</strong></div>
          <div class="info-box"><span>End date</span><strong>${escapeHTML(dateLabel(item.endDate))}</strong></div>
        </div>
        <h2>Potential community impact</h2>
        <p>${escapeHTML(item.impact)}</p>
        <h2>Access information</h2>
        <p>${escapeHTML(item.access)}</p>
        <div class="demo-banner"><span>ⓘ</span><div><strong>Important notice</strong><p>This page contains fictional demonstration content for an academic prototype. Dates, locations and impacts are not official construction information.</p></div></div>
      </article>`;
    } catch (error) {
      target.innerHTML = `<article class="detail-article"><h1>Announcement not found</h1><p>${escapeHTML(error.message)}</p><a class="text-link" href="${escapeHTML(back)}">Back to announcements →</a></article>`;
    }
  }

  function setupMenu() {
    const toggle = document.querySelector(".menu-toggle");
    const nav = document.querySelector(".nav-links");
    if (!toggle || !nav) return;
    if (!nav.id) nav.id = "main-nav";
    toggle.setAttribute("aria-controls", nav.id);
    toggle.addEventListener("click", () => {
      const open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !nav.classList.contains("open")) return;
      nav.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus();
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    setupMenu();
    renderHome();
    renderList();
    renderDetail();
  });
})();
