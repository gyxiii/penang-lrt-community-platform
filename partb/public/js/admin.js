/* Administrator workspace (Part B: authenticated, database-backed). */
(() => {
  "use strict";
  const { get, patch, post, remove, escapeHTML, dateTimeLabel, sessionChannel } = window.MC;
  const $ = (id) => document.getElementById(id);
  const channel = sessionChannel();
  // Recheck the dashboard on the server when another tab changes identity.
  if (channel) channel.onmessage = () => location.reload();

  const state = {
    user: null,
    selected: null,
    locations: [],
    queueRequest: 0,
    detailRequest: 0,
    noticeRequest: 0,
    locationRequest: 0,
    editingNotice: null,
    noticeDirty: false,
    saving: false,
  };

  function signInAgain() {
    const ref = state.selected || new URLSearchParams(location.search).get("reference");
    const suffix = /^MC-FB-[A-Z0-9-]{3,32}$/i.test(ref) ? "&reference=" + ref.toUpperCase() : "";
    location.replace("/login.html?next=/admin.html&reason=ended" + suffix);
  }

  async function showError(error, box = $("ad-error")) {
    if (error.status === 401 || error.status === 403) {
      // A refused write may be a CSRF or permission error, not an expired login.
      try {
        const { user } = await get("/api/auth/me");
        if (!user) return signInAgain();
        if (user.id !== state.user?.id || user.role !== state.user?.role) return location.reload();
        box.textContent = "The request was refused. You are still signed in. Check your permissions and try again.";
      } catch {
        box.textContent = "We could not check your session. Check your connection and reload the dashboard.";
      }
    } else {
      const labels = { title: "Title", name: "Location name", impact: "Community impact", access: "Access information" };
      box.textContent = error.fields ? Object.entries(error.fields).map(([key, message]) =>
        labels[key] ? `${labels[key]}: ${message}` : message).join(" ") : error.message;
    }
    box.hidden = false;
  }

  function showSuccess(box, message) {
    box.textContent = message;
    box.hidden = false;
    box.focus();
  }

  function injectSessionBar() {
    const heading = document.querySelector(".page-heading");
    if (!heading || !state.user) return;
    $("ad-workspace-label").textContent = state.user.role === "admin" ? "ADMINISTRATOR WORKSPACE" : "STAFF WORKSPACE";
    const bar = document.createElement("div");
    bar.className = "ad-session-bar";
    bar.innerHTML = `<span>Signed in as <strong>${escapeHTML(state.user.name)}</strong> · ${escapeHTML(state.user.role)}</span>
      <button type="button" class="button button-quiet" id="ad-logout">Sign out</button>`;
    heading.appendChild(bar);
    $("ad-logout").addEventListener("click", async () => {
      $("ad-logout").disabled = true;
      try {
        // Refresh an expired or stale CSRF cookie before the one logout request.
        const { user } = await get("/api/auth/me");
        if (user && user.id !== state.user.id) return location.reload();
        if (user) {
          const result = await post("/api/auth/logout", {});
          if (!result?.ok) throw new Error("Sign-out was not confirmed. Please try again.");
        }
        channel?.postMessage("signed-out");
        location.replace("/login.html");
      } catch {
        $("ad-logout").disabled = false;
        showError(new Error("Sign-out was not confirmed. Check your connection and try again."));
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
    const areas = Object.entries(meta.areas);
    const types = meta.noticeTypes.map((type) => [type, type]);
    const statuses = meta.statuses.map((s) => [s, s]);
    fillSelect($("ad-status"), statuses, "All statuses");
    fillSelect($("ad-area"), areas, "All areas");
    fillSelect($("ad-category"), meta.categories.map((c) => [c, c]), "All categories");
    fillSelect($("ad-next-status"), statuses, "Choose a status");
    fillSelect($("ad-announcement-area"), areas, "All areas");
    fillSelect($("ad-announcement-type"), types, "All types");
    fillSelect($("ad-notice-area"), areas, "Choose an area");
    fillSelect($("ad-notice-type"), types, "Choose a notice type");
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

  function filterParams(fields) {
    const params = new URLSearchParams();
    Object.entries(fields).forEach(([key, id]) => {
      const value = $(id).value.trim();
      if (value) params.set(key, value);
    });
    return params;
  }

  const feedbackFields = { q: "ad-search", status: "ad-status", area: "ad-area", category: "ad-category" };
  const noticeFields = { q: "ad-announcement-search", area: "ad-announcement-area", type: "ad-announcement-type" };

  async function loadQueue() {
    const request = ++state.queueRequest;
    const items = await get(`/api/feedback?${filterParams(feedbackFields)}`);
    if (state.queueRequest !== request) return;
    $("ad-list").innerHTML = items.map(queueRow).join("");
    $("ad-empty").hidden = items.length !== 0;
    $("ad-queue-count").textContent = `${items.length} report${items.length === 1 ? "" : "s"}`;
    $("ad-results").textContent = `${items.length} matching report${items.length === 1 ? "" : "s"}`;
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
    if (state.saving) return;
    const request = ++state.detailRequest;
    try {
      const record = await get(`/api/feedback/${encodeURIComponent(reference)}`);
      if (request === state.detailRequest) renderRecord(record);
    } catch (error) {
      showError(error);
    }
  }

  function renderRecord(record) {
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
    $("ad-photo").hidden = !record.photo;
    if (record.photo) {
      $("ad-photo-image").src = record.photo.dataUrl;
      $("ad-photo-name").textContent = record.photo.name;
    } else {
      $("ad-photo-image").removeAttribute("src");
      $("ad-photo-name").textContent = "";
    }
    $("ad-public-link").href = `tracking.html?reference=${encodeURIComponent(record.id)}`;
    renderHistory(record);
    $("ad-update-form").reset();
    $("ad-note-count").textContent = "0 / 1,500";
    $("ad-update-error").hidden = true;
    $("ad-update-success").hidden = true;
    if (!state.saving) $("ad-detail").focus();
    document.querySelectorAll("#ad-list .ad-row").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.reference === record.id));
    });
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

    state.detailRequest++;
    try {
      const updated = await patch(`/api/feedback/${encodeURIComponent(state.selected)}`, { status, note });
      renderRecord(updated);
      showSuccess($("ad-update-success"), "Status saved. Open tracking pages check for updates every 15 seconds while visible.");
      await Promise.all([loadStats(), loadQueue()]).catch(showError);
    } catch (err) {
      showError(err, error);
    } finally {
      state.saving = false;
      button.disabled = false;
      button.textContent = "Save status update →";
    }
  }

  function setupFilters(fields, reset, load) {
    let timer = null;
    Object.entries(fields).forEach(([key, id]) => {
      $(id).addEventListener(key === "q" ? "input" : "change", () => {
        clearTimeout(timer);
        timer = setTimeout(() => load().catch(showError), key === "q" ? 200 : 0);
      });
    });
    reset.addEventListener("click", () => {
      clearTimeout(timer);
      Object.values(fields).forEach((id) => { $(id).value = ""; });
      load().catch(showError);
    });
  }

  function setupTabs() {
    $("ad-tab-users").hidden = state.user.role !== "admin";
    const tabs = [...document.querySelectorAll(".ad-tab:not([hidden])")];
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => {
        $("ad-error").hidden = true;
        tabs.forEach((otherTab, i) => {
          otherTab.setAttribute("aria-selected", String(i === index));
          otherTab.tabIndex = i === index ? 0 : -1;
          $(otherTab.getAttribute("aria-controls")).hidden = i !== index;
        });
        if (tab.id === "ad-tab-announcements") {
          Promise.all([loadAnnouncements(), loadLocations()]).catch(showError);
        } else if (tab.id === "ad-tab-users") {
          loadUsers().catch(showError);
        } else {
          Promise.all([loadStats(), loadQueue()]).catch(showError);
        }
      });
      tab.addEventListener("keydown", (event) => {
        const next = {
          ArrowLeft: (index + tabs.length - 1) % tabs.length,
          ArrowRight: (index + 1) % tabs.length,
          Home: 0,
          End: tabs.length - 1,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        tabs[next].focus();
        tabs[next].click();
      });
    });
  }

  async function loadAnnouncements() {
    const request = ++state.noticeRequest;
    const items = await get(`/api/announcements?manage=1&${filterParams(noticeFields)}`);
    if (request !== state.noticeRequest) return;
    const container = $("ad-announcements");
    $("ad-announcement-empty").hidden = items.length !== 0;
    $("ad-announcement-count").textContent = `${items.length} notice${items.length === 1 ? "" : "s"}`;
    $("ad-announcement-results").textContent = `${items.length} matching notice${items.length === 1 ? "" : "s"}`;
    container.innerHTML = items.map((item) => `
      <article class="ad-notice" data-notice-id="${escapeHTML(item.id)}">
        <div class="ad-notice-head">
          <span class="tag">${escapeHTML(item.type)}</span>
          <span class="ad-notice-ref">${escapeHTML(item.id)}</span>
        </div>
        <h3>${escapeHTML(item.title)}</h3>
        <p>${escapeHTML(item.impact)}</p>
        <small>${escapeHTML(item.location || item.areaLabel)} · ${escapeHTML(item.startDate)} → ${escapeHTML(item.endDate)} · ${escapeHTML(item.phase)}</small>
        <div class="ad-notice-actions">
          <a class="text-link" href="announcement-detail.html?id=${encodeURIComponent(item.id)}">View public notice →</a>
          <span>
            <button type="button" data-action="edit" aria-label="Edit ${escapeHTML(item.title)}">Edit</button>
            <button type="button" data-action="delete" aria-label="Delete ${escapeHTML(item.title)}">Delete</button>
          </span>
        </div>
      </article>`).join("");
    Array.from(container.children).forEach((card, index) => {
      const item = items[index];
      card.querySelector('[data-action="edit"]').onclick = () => editNotice(item);
      card.querySelector('[data-action="delete"]').onclick = () => confirmDelete(item);
    });
  }

  function resetNoticeForm() {
    state.editingNotice = null;
    state.noticeDirty = false;
    $("ad-notice-form").reset();
    $("ad-end-date").removeAttribute("min");
    fillLocations();
    $("ad-publisher").querySelector("summary").textContent = "Publish an announcement";
    $("ad-publish").textContent = "Publish notice";
    $("ad-notice-cancel").hidden = true;
    $("ad-notice-error").hidden = true;
    $("ad-publisher").open = false;
  }

  function editNotice(item) {
    if ($("ad-publish").disabled) return;
    if (state.noticeDirty && !window.confirm("Discard the unsaved form changes and open this notice?")) return;
    resetNoticeForm();
    state.editingNotice = item;
    const form = $("ad-notice-form");
    for (const field of ["title", "type", "area", "startDate", "endDate", "impact", "access"]) {
      form.elements.namedItem(field).value = item[field];
    }
    $("ad-end-date").min = item.startDate;
    fillLocations(item.locationId);
    if (item.locationId && !$("ad-notice-location").value) loadLocations().catch(showError);
    $("ad-notice-success").hidden = $("ad-notice-action-error").hidden = true;
    const publisher = $("ad-publisher");
    publisher.querySelector("summary").textContent = `Edit announcement · ${item.id}`;
    $("ad-publish").textContent = "Save changes";
    $("ad-notice-cancel").hidden = false;
    publisher.open = true;
    $("ad-notice-title").focus({ preventScroll: true });
    publisher.scrollIntoView({ block: "start", behavior: "instant" });
  }

  function confirmDelete(item) {
    if ($("ad-publish").disabled) return;
    const dialog = $("ad-delete-dialog");
    $("ad-delete-notice").textContent = `${item.title} · ${item.id}`;
    $("ad-delete-confirm").onclick = () => deleteNotice(item);
    dialog.showModal();
  }

  async function deleteNotice(item) {
    const confirm = $("ad-delete-confirm");
    if (confirm.disabled) return;
    const dialog = $("ad-delete-dialog");
    const errorBox = $("ad-notice-action-error");
    confirm.disabled = $("ad-delete-cancel").disabled = true;
    errorBox.hidden = $("ad-notice-success").hidden = true;
    try {
      await remove(`/api/announcements/${encodeURIComponent(item.id)}`, item.etag);
      dialog.close();
      if (state.editingNotice?.id === item.id) resetNoticeForm();
      showSuccess($("ad-notice-success"), `Deleted ${item.id}. Other notices are unchanged.`);
      await loadAnnouncements().catch(showError);
    } catch (error) {
      dialog.close();
      await showError(error, errorBox);
      errorBox.focus();
      if (error.status === 404 || error.status === 412) await loadAnnouncements().catch(showError);
    } finally {
      confirm.disabled = $("ad-delete-cancel").disabled = false;
    }
  }

  function toggleNewLocation() {
    const fields = $("ad-new-location");
    fields.hidden = fields.disabled = $("ad-notice-location").value !== "new";
  }

  function fillLocations(selected = $("ad-notice-location").value) {
    const area = $("ad-notice-area").value;
    const select = $("ad-notice-location");
    const matches = state.locations.filter((site) => site.area === area);
    const choices = matches.map((site) => [site.id, `${site.name} (${site.lat}, ${site.lng})`]);
    // API-created notices may have no marker. Editing text must not assign one.
    if (area && state.editingNotice && !state.editingNotice.locationId) {
      choices.unshift(["unlinked", "Keep without a map location"]);
      if (!selected) selected = "unlinked";
    }
    if (area) choices.push(["new", "Add a new location…"]);
    select.disabled = !area;
    fillSelect(select, choices, area ? "Choose a map location" : "Choose an area first");
    if (selected) select.value = selected;
    else if (matches.length === 1) select.value = matches[0].id;
    toggleNewLocation();
  }

  async function loadLocations() {
    const request = ++state.locationRequest;
    const locations = await get("/api/locations");
    if (request !== state.locationRequest) return;
    state.locations = locations;
    const editing = state.editingNotice;
    const original = editing?.area === $("ad-notice-area").value ? editing.locationId : "";
    fillLocations($("ad-notice-location").value || original);
  }

  async function saveNotice(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $("ad-publish");
    if (button.disabled) return;
    const { siteName, lat, lng, ...notice } = Object.fromEntries(new FormData(form));
    if (notice.locationId === "unlinked") delete notice.locationId;
    if (notice.locationId === "new") {
      delete notice.locationId;
      notice.location = { name: siteName, lat: Number(lat), lng: Number(lng) };
    }
    const editing = state.editingNotice;
    button.disabled = form.inert = true;
    $("ad-notice-error").hidden = true;
    $("ad-notice-success").hidden = $("ad-notice-action-error").hidden = true;
    try {
      const result = editing
        ? await patch(`/api/announcements/${encodeURIComponent(editing.id)}`, notice, editing.etag)
        : await post("/api/announcements", notice);
      resetNoticeForm();
      const box = $("ad-notice-success");
      showSuccess(box, `${editing ? "Updated" : "Published"} ${result.id}. `);
      const id = encodeURIComponent(result.id);
      box.insertAdjacentHTML("beforeend", `<a href="announcement-detail.html?id=${id}">View public notice</a>`);
      if (result.locationId) box.insertAdjacentHTML("beforeend", ` · <a href="map.html?notice=${id}">View on map</a>`);
      if (editing) loadAnnouncements().catch(showError);
      else $("ad-announcement-reset").click();
      if (notice.location) loadLocations().catch(showError);
    } catch (error) {
      await showError(error, $("ad-notice-error"));
      if (error.status === 404 || error.status === 412) {
        await Promise.all([loadAnnouncements(), loadLocations()]).catch(showError);
      }
    } finally {
      button.disabled = form.inert = false;
    }
  }

  async function createUser(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $("ad-create-user");
    if (button.disabled) return;
    button.disabled = true;
    $("ad-user-error").hidden = true;
    $("ad-role-error").hidden = true;
    $("ad-user-success").hidden = true;
    try {
      const account = await post("/api/users", Object.fromEntries(new FormData(form)));
      form.reset();
      $("ad-account-editor").open = false;
      showSuccess($("ad-user-success"), `Created account for ${account.email} (${account.role}).`);
      await loadUsers().catch(showError);
    } catch (error) {
      showError(error, $("ad-user-error"));
    } finally {
      button.disabled = false;
    }
  }

  async function loadUsers() {
    const users = await get("/api/users");
    $("ad-user-count").textContent = `${users.length} account${users.length === 1 ? "" : "s"}`;
    $("ad-users").replaceChildren(...users.map((user) => {
      const row = document.createElement("article");
      row.className = "ad-account";
      row.innerHTML = `<div><strong>${escapeHTML(user.name)}</strong><small>${escapeHTML(user.email)}</small></div>`;
      if (user.id === state.user.id) {
        row.insertAdjacentHTML("beforeend", '<span class="tag">Administrator · You</span>');
        return row;
      }
      const form = document.createElement("form");
      form.className = "ad-role";
      form.innerHTML = `<label class="field"><span class="mc-sr-only">Role for ${escapeHTML(user.email)}</span>
        <select name="role">${$("ad-user-role").innerHTML}</select></label>
        <button type="submit" class="button button-quiet" disabled>Save role</button>`;
      const select = form.elements.role;
      const save = form.querySelector("button");
      select.value = user.role;
      select.addEventListener("change", () => { save.disabled = select.value === user.role; });
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (save.disabled) return;
        save.disabled = select.disabled = true;
        $("ad-role-error").hidden = true;
        $("ad-user-success").hidden = true;
        try {
          await patch(`/api/users/${user.id}`, { role: select.value });
          user.role = select.value;
          showSuccess($("ad-user-success"), `Role for ${user.email} changed to ${user.role}. They must sign in again.`);
        } catch (error) {
          showError(error, $("ad-role-error"));
        } finally {
          save.disabled = select.value === user.role;
          select.disabled = false;
        }
      });
      row.append(form);
      return row;
    }));
  }

  async function init() {
    try {
      const { user } = await get("/api/auth/me");
      if (!user || !["staff", "admin"].includes(user.role)) {
        signInAgain();
        return;
      }
      state.user = user;
      injectSessionBar();
      await loadMeta();
      setupTabs();
      setupFilters(feedbackFields, $("ad-reset"), loadQueue);
      setupFilters(noticeFields, $("ad-announcement-reset"), loadAnnouncements);
      $("ad-empty-reset").addEventListener("click", () => $("ad-reset").click());
      $("ad-notice-area").addEventListener("change", () => {
        $("ad-notice-location").value = "";
        fillLocations();
      });
      $("ad-notice-location").addEventListener("change", toggleNewLocation);
      $("ad-start-date").addEventListener("input", () => {
        $("ad-end-date").min = $("ad-start-date").value;
      });
      $("ad-notice-form").addEventListener("submit", saveNotice);
      $("ad-notice-form").addEventListener("input", () => { state.noticeDirty = true; });
      $("ad-notice-cancel").addEventListener("click", () => {
        const id = state.editingNotice.id;
        resetNoticeForm();
        const card = $("ad-announcements").querySelector(`[data-notice-id="${CSS.escape(id)}"]`);
        (card?.querySelector('[data-action="edit"]') || $("ad-publisher").querySelector("summary")).focus();
      });
      $("ad-delete-cancel").addEventListener("click", () => $("ad-delete-dialog").close());
      $("ad-delete-dialog").addEventListener("cancel", event => {
        if ($("ad-delete-confirm").disabled) event.preventDefault();
      });
      if (state.user.role === "admin") $("ad-user-form").addEventListener("submit", createUser);
      $("ad-publisher").addEventListener("toggle", (event) => {
        if (event.target.open) $("ad-notice-success").hidden = true;
      });
      $("ad-account-editor").addEventListener("toggle", (event) => {
        if (event.target.open) $("ad-user-success").hidden = true;
      });
      $("ad-update-form").addEventListener("submit", saveUpdate);
      $("ad-update-form").addEventListener("input", () => { $("ad-update-success").hidden = true; });
      const note = $("ad-note");
      note.addEventListener("input", () => {
        $("ad-note-count").textContent = `${note.value.length.toLocaleString("en-MY")} / 1,500`;
      });
      await Promise.all([loadStats(), loadQueue()]);
      const requested = new URLSearchParams(location.search).get("reference");
      if (requested) await openRecord(requested.toUpperCase());
    } catch (error) {
      showError(error);
    }
  }

  document.addEventListener("DOMContentLoaded", init);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
})();
