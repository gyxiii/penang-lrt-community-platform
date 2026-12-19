/* Impact map: schematic rendering of the locations and notices served by the API. */
(() => {
  "use strict";
  const { get, escapeHTML, dateLabel } = window.MC;

  const BOUNDS = { south: 5.24, north: 5.47, west: 100.17, east: 100.45 };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const COLORS = { "Road access": "#b66a1c", "Pedestrian access": "#116b70", "Construction schedule": "#4b5d8a", "General update": "#4b5d8a" };

  const state = { sites: [], notices: [], filtered: [], selected: null, filters: { q: "", area: "", type: "" } };

  const $ = (id) => document.getElementById(id);

  function project(lat, lng) {
    const x = ((lng - BOUNDS.west) / (BOUNDS.east - BOUNDS.west)) * 660 + 30;
    const y = ((BOUNDS.north - lat) / (BOUNDS.north - BOUNDS.south)) * 440 + 30;
    return { x, y };
  }

  function noticesFor(site) {
    return state.notices.filter((n) => n.area === site.area
      && (!state.filters.type || n.type === state.filters.type));
  }

  function matches(site) {
    const keyword = state.filters.q.toLowerCase();
    if (state.filters.area && site.area !== state.filters.area) return false;
    const notices = noticesFor(site);
    if (state.filters.type && notices.length === 0) return false;
    if (!keyword) return true;
    return [site.name, site.areaLabel, ...notices.flatMap((n) => [n.title, n.id, n.type])]
      .join(" ").toLowerCase().includes(keyword);
  }

  function renderSidebar() {
    const container = $("map-results");
    container.innerHTML = state.filtered.map((site, index) => {
      const notices = noticesFor(site);
      return `
      <button type="button" class="mc-map-result${state.selected === site.id ? " is-selected" : ""}" data-site="${escapeHTML(site.id)}">
        <span class="mc-map-result-top"><span class="mc-map-ref">${escapeHTML(site.id)}</span><span class="tag">${notices.length} notice${notices.length === 1 ? "" : "s"}</span></span>
        <strong>${escapeHTML(site.name)}</strong>
        <small>${escapeHTML(site.areaLabel)} · ${escapeHTML(site.note)}</small>
      </button>`;
    }).join("");
    $("map-result-count").textContent = `${state.filtered.length} location${state.filtered.length === 1 ? "" : "s"} · ${state.notices.length} linked notices`;
    container.querySelectorAll("[data-site]").forEach((button) => {
      button.addEventListener("click", () => selectSite(button.dataset.site));
    });
  }

  function renderMarkers() {
    const group = $("map-markers");
    group.replaceChildren();
    state.filtered.forEach((site) => {
      const { x, y } = project(site.lat, site.lng);
      const selected = state.selected === site.id;
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("cx", x);
      circle.setAttribute("cy", y);
      circle.setAttribute("r", selected ? 16 : 13);
      circle.setAttribute("fill", selected ? "#116b70" : "#ffffff");
      circle.setAttribute("stroke", "#116b70");
      circle.setAttribute("stroke-width", "3");
      circle.style.cursor = "pointer";
      circle.setAttribute("tabindex", "0");
      circle.setAttribute("role", "button");
      circle.setAttribute("aria-label", `${site.name}, ${site.areaLabel}`);
      circle.addEventListener("click", () => selectSite(site.id));
      circle.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectSite(site.id);
        }
      });
      group.appendChild(circle);

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("x", x);
      label.setAttribute("y", y + 4.5);
      label.setAttribute("text-anchor", "middle");
      label.setAttribute("font-size", "12");
      label.setAttribute("font-weight", "700");
      label.setAttribute("fill", selected ? "#ffffff" : "#116b70");
      label.textContent = String(state.filtered.indexOf(site) + 1);
      label.style.pointerEvents = "none";
      group.appendChild(label);

      const name = document.createElementNS(SVG_NS, "text");
      name.setAttribute("x", x);
      name.setAttribute("y", y + 32);
      name.setAttribute("text-anchor", "middle");
      name.setAttribute("font-size", "11");
      name.setAttribute("fill", "#1f2937");
      name.textContent = site.name;
      name.style.pointerEvents = "none";
      group.appendChild(name);
    });
  }

  function renderDetail() {
    const panel = $("map-detail");
    const site = state.sites.find((s) => s.id === state.selected);
    if (!site) {
      panel.hidden = true;
      return;
    }
    const notices = noticesFor(site);
    panel.hidden = false;
    panel.innerHTML = `
      <div class="mc-map-detail-head">
        <div><p class="eyebrow">${escapeHTML(site.id)} · ${escapeHTML(site.areaLabel)}</p><h2>${escapeHTML(site.name)}</h2></div>
        <button type="button" class="mc-map-detail-close" id="map-detail-close" aria-label="Close location details">×</button>
      </div>
      <p class="mc-map-detail-note">${escapeHTML(site.note)}</p>
      ${notices.length ? notices.map((notice) => `
        <article class="mc-map-notice">
          <div class="notice-meta"><span class="tag">${escapeHTML(notice.type)}</span><span class="notice-date">${escapeHTML(dateLabel(notice.startDate))}</span></div>
          <h3>${escapeHTML(notice.title)}</h3>
          <p>${escapeHTML(notice.impact)}</p>
          <p class="mc-map-access"><strong>Access:</strong> ${escapeHTML(notice.access)}</p>
          <a class="text-link" href="announcement-detail.html?id=${encodeURIComponent(notice.id)}">Read full announcement →</a>
        </article>`).join("") : "<p>No published notice matches the current filters for this location.</p>"}
    `;
    $("map-detail-close").addEventListener("click", () => {
      state.selected = null;
      renderSidebar();
      renderMarkers();
      renderDetail();
    });
  }

  function selectSite(id) {
    state.selected = id;
    renderSidebar();
    renderMarkers();
    renderDetail();
    $("map-status").textContent = `Selected ${state.sites.find((s) => s.id === id).name}`;
  }

  function applyFilters() {
    state.filtered = state.sites.filter(matches);
    if (!state.filtered.some((s) => s.id === state.selected)) state.selected = null;
    renderSidebar();
    renderMarkers();
    renderDetail();
  }

  async function init() {
    try {
      const [sites, notices] = await Promise.all([get("/api/locations"), get("/api/announcements")]);
      state.sites = sites;
      state.notices = notices;
      state.filtered = sites;

      const areas = [...new Map(sites.map((s) => [s.area, s.areaLabel])).entries()];
      areas.forEach(([value, label]) => $("map-area").append(new Option(label, value)));
      const types = [...new Set(notices.map((n) => n.type))];
      types.forEach((type) => $("map-type").append(new Option(type, type)));

      const search = $("map-search");
      let timer = null;
      search.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          state.filters.q = search.value.trim();
          applyFilters();
        }, 200);
      });
      $("map-area").addEventListener("change", (event) => {
        state.filters.area = event.target.value;
        applyFilters();
      });
      $("map-type").addEventListener("change", (event) => {
        state.filters.type = event.target.value;
        applyFilters();
      });
      $("map-reset-filters").addEventListener("click", () => {
        state.filters = { q: "", area: "", type: "" };
        search.value = "";
        $("map-area").value = "";
        $("map-type").value = "";
        applyFilters();
      });

      const requested = new URLSearchParams(location.search).get("notice");
      if (requested) {
        const notice = notices.find((n) => n.id === requested);
        if (notice) {
          const site = sites.find((s) => s.area === notice.area);
          if (site) state.selected = site.id;
        }
      }

      renderSidebar();
      renderMarkers();
      if (state.selected) renderDetail();
    } catch (error) {
      $("map-status").textContent = `Could not load map data: ${error.message}`;
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
