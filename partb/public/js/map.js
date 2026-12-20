/* Public impact map. Both base layers use the same locations from SQLite. */
(() => {
  "use strict";
  const { get, escapeHTML: safe, periodLabel } = window.MC;
  const $ = (id) => document.getElementById(id);
  const panel = $("map-detail");
  const search = $("map-search");
  const area = $("map-area");
  const type = $("map-type");
  const coords = (site) => [site.lat, site.lng];
  const samePoint = (a, b) => a.lat === b.lat && a.lng === b.lng;
  const kind = (notice) => {
    if (notice.type === "Road access") return "mc-road";
    if (notice.type === "Pedestrian access") return "mc-walk";
    return "mc-update";
  };

  let map, markers, schematic, streets, bounds, streetTimer;
  let sites = [], results = [], selected = null, activeNotice = null;

  function setupMap() {
    bounds = L.latLngBounds([[5.255, 100.19], [5.46, 100.435]]);
    map = L.map("construction-map", { zoomControl: false, scrollWheelZoom: false, zoomSnap: 0.25,
      minZoom: 1, maxZoom: 18, zoomAnimation: false, fadeAnimation: false });
    L.control.zoom({ position: "topright" }).addTo(map);
    map.attributionControl.setPrefix(false);
    schematic = L.imageOverlay("assets/map/penang-schematic.svg", bounds, {
      attribution: "Self-authored schematic · not to scale"
    });
    streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      referrerPolicy: "origin",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    });
    markers = L.layerGroup().addTo(map);
    // The local diagram is the default. Only request online tiles on explicit selection.
    streets.on("loading", () => {
      clearTimeout(streetTimer);
      streetTimer = setTimeout(streetError, 10000);
    });
    streets.on("load", () => clearTimeout(streetTimer));
    streets.on("tileerror", streetError);
    $("map-schematic").addEventListener("click", () => setLayer(false));
    $("map-street").addEventListener("click", () => setLayer(true));
    $("map-fit").addEventListener("click", () => select(null));
    map.on("resize", () => fitResults());
    setLayer(false);
  }

  function streetError() {
    if (map.hasLayer(streets)) setLayer(false, "Street map unavailable. Showing the schematic.");
  }

  function setLayer(online, message = "") {
    clearTimeout(streetTimer);
    map.removeLayer(online ? schematic : streets);
    map.setMaxBounds(online ? null : bounds.pad(0.1));
    map.setMinZoom(online ? 1 : 10);
    map.setMaxZoom(online ? 18 : 14);
    if (!online) schematic.addTo(map);
    $("map-street").setAttribute("aria-pressed", String(online));
    $("map-schematic").setAttribute("aria-pressed", String(!online));
    renderMarkers(online);
    fitResults(online);
    if (online) streets.addTo(map);
    if (message) $("map-status").textContent = message;
  }

  function fitResults(online = map.hasLayer(streets)) {
    const visible = selected ? [selected] : results;
    const points = visible.map(coords).filter((point) => online || bounds.contains(point));
    if (!points.length) {
      map.fitBounds(bounds, { animate: false });
      return;
    }
    const overlay = !panel.hidden && getComputedStyle(panel).position === "absolute";
    const bottom = overlay ? map.getSize().y - panel.offsetTop + 10 : 72;
    map.fitBounds(points, { maxZoom: selected ? 13.5 : 13, animate: false,
      paddingTopLeft: [35, 140], paddingBottomRight: [70, bottom] });
  }

  function renderMarkers(online = map.hasLayer(streets)) {
    markers.clearLayers();
    const groups = new Map();
    let outside = 0;
    for (const site of results) {
      if (!online && !bounds.contains(coords(site))) {
        outside++;
        continue;
      }
      const key = coords(site).join(",");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(site);
    }
    for (const group of groups.values()) {
      const active = group.includes(selected);
      const site = active ? selected : group[0];
      const notice = active ? activeNotice : site.notices[0];
      const icon = L.divIcon({
        className: `mc-map-pin ${kind(notice)}${active ? " selected" : ""}`,
        iconSize: [35, 35], iconAnchor: [17, 35],
        html: `<span class="mc-map-pin-core"><span>${site.number}${group.length > 1 ? "+" : ""}</span></span>`
      });
      const title = group.map((s) => s.name).join(" / ");
      const marker = L.marker(coords(site), { icon, title, keyboard: true, zIndexOffset: active ? 1000 : 0 })
        .addTo(markers).on("click", () => select(site));
      const pin = marker.getElement();
      pin.setAttribute("aria-label", `View ${title} construction details`);
      pin.setAttribute("aria-pressed", String(active));
      pin.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        select(site);
      });
    }
    $("map-status").textContent = outside
      ? `${outside} outside the schematic. Use Street map or the list.`
      : online ? "Street map · approximate points" : "Schematic · approximate points";
  }

  function renderList() {
    const count = results.reduce((n, s) => n + s.notices.length, 0);
    $("map-result-count").textContent = `${results.length} location${results.length === 1 ? "" : "s"} · ${count} linked notice${count === 1 ? "" : "s"}`;
    $("map-results").innerHTML = results.map((site) => {
      const notice = site === selected ? activeNotice : site.notices[0];
      return `<button class="mc-map-card mc-map-result" type="button" data-site="${safe(site.id)}" aria-pressed="${site === selected}">
        <span class="mc-map-card-top"><span>${safe(site.id)}</span><span class="mc-map-card-count">${site.notices.length} notice${site.notices.length === 1 ? "" : "s"}</span></span>
        <strong class="mc-map-card-title">${site.number}. ${safe(site.name)}</strong>
        <span class="mc-map-card-type"><i class="mc-map-dot ${kind(notice)}"></i>${safe(notice.type)} · ${safe(site.areaLabel)}</span>
        <span class="mc-map-card-date">${safe(notice.title)}</span>
      </button>`;
    }).join("") || '<div class="mc-map-empty"><h3>No matching work areas</h3><p>Try another keyword or reset the filters.</p></div>';
  }

  function renderDetail() {
    panel.hidden = !selected;
    if (!selected) {
      panel.replaceChildren();
      return;
    }
    const site = selected, notice = activeNotice;
    const nearby = results.filter((s) => samePoint(site, s));
    const otherSites = nearby.length < 2 ? "" : `<div class="mc-map-notice-picker"><span>At this point</span>
      ${nearby.map((s) => `<button type="button" data-site="${safe(s.id)}" aria-pressed="${s === site}">${s.number}. ${safe(s.name)}</button>`).join("")}</div>`;
    const picker = site.notices.length < 2 ? "" : `<div class="mc-map-notice-picker"><span>Linked notices</span>
      ${site.notices.map((n) => `<button type="button" data-notice="${safe(n.id)}" aria-pressed="${n === notice}">${safe(n.id)}</button>`).join("")}</div>`;
    panel.innerHTML = `
      <div class="mc-map-detail-top">
        <div><h2>${safe(site.name)}</h2>
          <p class="mc-map-detail-summary">${safe(site.areaLabel)} · ${site.lat.toFixed(6)}, ${site.lng.toFixed(6)}</p></div>
        <button type="button" class="mc-map-detail-close" id="map-detail-close" aria-label="Close location details">×</button>
      </div>
      ${site.note ? `<p class="mc-map-detail-summary">${safe(site.note)}</p>` : ""}
      ${otherSites}${picker}
      <article class="mc-map-notice">
        <div class="notice-meta"><span class="tag">${safe(notice.type)} · ${safe(notice.id)}</span>
          <span class="notice-date">${safe(periodLabel(notice.startDate, notice.endDate))}</span></div>
        <h3>${safe(notice.title)}</h3>
        <p class="mc-map-impact-text">${safe(notice.impact)}</p>
        <p class="mc-map-impact-text"><strong>Access</strong><br>${safe(notice.access)}</p>
        <a class="text-link" id="map-read-notice" href="announcement-detail.html?id=${encodeURIComponent(notice.id)}">Read full announcement →</a>
      </article>`;
    panel.scrollTop = 0;
  }

  function select(site, noticeId, focus = true) {
    selected = site;
    activeNotice = site && (site.notices.find((n) => n.id === noticeId) || site.notices[0]);
    renderList();
    renderDetail();
    renderMarkers();
    fitResults();
    if (site && focus) {
      const card = $("map-results").querySelector('[aria-pressed="true"]');
      card?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  }

  function applyFilters() {
    const query = search.value.trim().toLowerCase();
    results = sites.filter((s) => !area.value || area.value === s.area).map((site) => {
      const notices = site.notices.filter((n) => (!type.value || type.value === n.type)
        && [site.name, site.areaLabel, site.id, n.title, n.id, n.type, n.impact, n.access]
          .join(" ").toLowerCase().includes(query));
      return { ...site, notices };
    }).filter((s) => s.notices.length);
    select(results.find((s) => s.id === selected?.id) || null, activeNotice?.id, false);
  }

  async function init() {
    try {
      const [locations, notices] = await Promise.all([get("/api/locations"), get("/api/announcements")]);
      // A district can contain several independent work sites. Join only on the foreign key.
      sites = locations.map((site) => ({ ...site, notices: notices.filter((n) => n.locationId === site.id) }))
        .filter((s) => s.notices.length).map((site, i) => ({ ...site, number: i + 1 }));
      const areas = new Map(sites.map((s) => [s.area, s.areaLabel]));
      areas.forEach((label, value) => area.add(new Option(label, value)));
      new Set(sites.flatMap((s) => s.notices.map((n) => n.type))).forEach((value) => type.add(new Option(value, value)));
      setupMap();
      search.addEventListener("input", applyFilters);
      area.addEventListener("change", applyFilters);
      type.addEventListener("change", applyFilters);
      $("map-reset-filters").addEventListener("click", () => {
        search.value = area.value = type.value = "";
        selected = null;
        applyFilters();
      });
      $("map-results").addEventListener("click", chooseSite);
      panel.addEventListener("click", (event) => {
        if (event.target.closest("[data-site]")) return chooseSite(event);
        if (event.target.dataset.notice) select(selected, event.target.dataset.notice);
        if (event.target.closest("#map-detail-close")) {
          const index = results.indexOf(selected);
          select(null);
          $("map-results").children[index]?.focus();
        }
      });
      results = sites;
      const requested = new URLSearchParams(location.search).get("notice");
      const target = requested && sites.find((s) => s.notices.some((n) => n.id === requested));
      select(target || null, requested);
      if (requested && !target) $("map-status").textContent = "No map location is linked to this notice.";
    } catch (error) {
      $("map-status").textContent = `Could not load map data: ${error.message}`;
    }
  }

  function chooseSite(event) {
    const button = event.target.closest("[data-site]");
    if (button) select(results.find((s) => s.id === button.dataset.site));
  }

  document.addEventListener("DOMContentLoaded", init);
})();
