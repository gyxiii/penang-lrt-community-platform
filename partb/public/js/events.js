/* Date/time inputs on this page always refer to Malaysia (UTC+8). */
(() => {
  "use strict";
  const { get, post, escapeHTML: safe, dateTimeLabel } = window.MC;
  const $ = (id) => document.getElementById(id);
  const dialog = $("event-ticket");
  const filter = $("event-filter");
  const search = $("event-search");
  const form = $("event-form");
  const login = "login.html?next=events.html";
  const params = new URLSearchParams(location.search);
  const requestedId = params.get("eventId");
  let initialView = true;
  const formatter = (options) => new Intl.DateTimeFormat("en-MY", { timeZone: "Asia/Kuala_Lumpur", ...options });
  const month = formatter({ month: "short" });
  const day = formatter({ day: "2-digit" });
  const clock = formatter({ hour: "numeric", minute: "2-digit" });
  const calendar = formatter({ weekday: "short", year: "numeric", month: "short", day: "numeric" });
  let events = [], user = null, ticket = null, busy = false;

  function period(event) {
    const start = new Date(event.startsAt), end = new Date(event.endsAt);
    const sameDay = calendar.format(start) === calendar.format(end);
    return `${calendar.format(start)} · ${clock.format(start)} – ${sameDay ? "" : calendar.format(end) + " · "}${clock.format(end)} MYT`;
  }

  function message(text, error = false) {
    const box = $("event-message");
    box.hidden = !text;
    box.textContent = text;
    box.classList.toggle("ev-error", error);
    if (text) box.focus();
  }

  function sessionBar() {
    const participant = user?.role === "participant";
    const staff = ["admin", "staff"].includes(user?.role);
    $("event-session").hidden = false;
    $("event-identity").textContent = user ? `${user.name} · ${user.role}` : "Sign in as a participant to reserve a seat.";
    $("events-login").hidden = !!user;
    $("events-logout").hidden = !user;
    $("event-operations").hidden = !staff && user?.role !== "reviewer";
    $("publish").hidden = !staff;
    if (staff && location.hash === "#publish") {
      $("publish").open = true;
      $("publish").scrollIntoView({ block: "start" });
    }
    if (participant && !filter.querySelector('[value="mine"]')) {
      filter.add(new Option("My e-passes", "mine"));
    }
    const access = params.get("access");
    if (participant && (access === "admin" || access === "operations")) {
      $("event-access").hidden = false;
      $("event-access").textContent = access === "admin"
        ? "The dashboard is for project staff and administrators. You’re signed in as a participant. You can register here or select My e-passes below."
        : "Participants cannot access event operations. You can book a session here and show your e-pass at the entrance.";
    }
    if (participant) {
      const admin = document.querySelector('nav a[href="admin.html"]');
      if (admin) {
        admin.textContent = "My e-passes";
        admin.href = "events.html?view=mine";
      }
    }
  }

  function controls(event) {
    if (event.registered) {
      const state = event.checkedInAt ? "Checked in" : event.ended ? "Expired" : "Registered";
      return `<span class="tag">${state}</span><button class="button button-secondary" data-ticket="${event.id}" type="button">View e-pass</button>`;
    }
    if (event.ended) return '<span class="tag amber">Ended</span>';
    const staff = ["admin", "staff"].includes(user?.role);
    if (!event.remaining && !staff) return '<span class="tag amber">Full</span>';
    let action = "";
    if (user?.role === "participant") {
      action = `<button class="button button-primary" data-register="${event.id}" type="button">Register</button>`;
    } else if (!user) {
      action = `<a class="button button-secondary" href="${login}&amp;eventId=${event.id}">Sign in to register</a>`;
    } else if (staff) {
      action = `<a class="text-link" href="operations.html?eventId=${event.id}#check-in">Check in guests →</a>`;
    }
    return `<span class="tag">${event.remaining} of ${event.capacity} seats left</span>${action}`;
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const visible = events.filter((event) => {
      if (filter.value === "selected" && String(event.id) !== requestedId) return false;
      if (filter.value === "mine" && !event.registered) return false;
      if (filter.value === "past" && !event.ended) return false;
      if (filter.value === "upcoming" && event.ended) return false;
      return [event.title, event.venue, event.description].join(" ").toLowerCase().includes(query);
    });
    $("event-count").textContent = `${visible.length} session${visible.length === 1 ? "" : "s"} · Malaysia time`;
    $("event-list").innerHTML = visible.map((event) => {
      const date = new Date(event.startsAt);
      const confirm = filter.value === "selected" && user?.role === "participant" &&
        !event.registered && !event.ended && event.remaining > 0;
      return `<article class="ev-card" data-event="${event.id}" tabindex="-1">
        <div class="ev-date" aria-hidden="true"><span>${month.format(date).toUpperCase()}</span><strong>${day.format(date)}</strong></div>
        <div class="ev-info">
          <h3>${safe(event.title)}</h3>
          <p class="ev-when">${period(event)}</p>
          <p>${safe(event.venue)}</p>
        </div>
        <p class="ev-description">${safe(event.description)}</p>
        <div class="ev-controls">${controls(event)}${confirm ? "<p>Choose Register to reserve your seat.</p>" : ""}</div>
      </article>`;
    }).join("") || '<p class="ev-alert">No matching sessions. Try a different view or keyword.</p>';
  }

  async function reload() {
    const me = await get("/api/auth/me");
    if (user && (me.user?.id !== user.id || me.user?.role !== user.role)) {
      location.replace("events.html");
      return;
    }
    user = me.user;
    events = await get("/api/events");
    sessionBar();
    const chosen = events.find(e => String(e.id) === requestedId);
    if (initialView && chosen) {
      search.value = "";
      filter.add(new Option("Selected session", "selected"));
      filter.value = "selected";
      if (!user) $("events-login").href = login + "&eventId=" + chosen.id;
    } else if (initialView && requestedId) {
      message("This session is unavailable. Choose another session below.", true);
    } else if (initialView && user?.role === "participant" && params.get("view") === "mine") {
      filter.value = "mine";
    }
    render();
    if (initialView && chosen) {
      const card = $("event-list").querySelector("article");
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: "start", behavior: "instant" });
    }
    initialView = false;
  }

  function showTicket(data) {
    ticket = data;
    const status = ticket.checkedInAt ? "Checked in · " + dateTimeLabel(ticket.checkedInAt)
      : ticket.ended ? "Expired · This event has ended." : "Registered · Check-in runs from the listed start time until the session ends.";
    $("ticket-body").innerHTML = `
      <h2 id="pass-title">${safe(ticket.title)}</h2>
      <p>${period(ticket)}<br>${safe(ticket.venue)}</p>
      <p><strong>${safe(ticket.name)}</strong> · Pass #${ticket.registrationId}</p>
      <p class="ev-confirmation">${status}</p>
      ${ticket.qrDataUrl ? `<img id="ticket-qr" width="224" height="224" alt="QR e-pass for staff check-in" src="${safe(ticket.qrDataUrl)}">
        <div class="ev-code">
          <code id="ticket-token">${safe(ticket.token)}</code>
          <button type="button" class="button button-quiet" id="ticket-copy">Copy code</button>
          <a class="text-link" id="ticket-download" download="MutiaraChat-pass-${ticket.registrationId}.png" href="${safe(ticket.qrDataUrl)}">Save QR image</a>
        </div>` : ""}`;
    $("ticket-message").textContent = "";
    $("ticket-print").hidden = !ticket.qrDataUrl;
    $("ticket-copy")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(ticket.token);
        $("ticket-message").textContent = "E-pass code copied.";
      } catch {
        $("ticket-message").textContent = "Select the code above and copy it manually.";
      }
    });
    if (!dialog.open) dialog.showModal();
  }

  async function openPass(id, register, button) {
    if (busy) return;
    busy = true;
    button.disabled = true;
    message("");
    try {
      const data = register ? await post(`/api/events/${id}/register`, {}) : await get(`/api/events/${id}/ticket`);
      showTicket(data);
      const item = events.find((e) => e.id === data.eventId);
      if (item) {
        if (!item.registered) item.remaining--;
        Object.assign(item, { registered: true, checkedInAt: data.checkedInAt, ended: data.ended });
        render();
      }
    } catch (error) {
      if (error.status === 403) return location.replace(login + "&eventId=" + encodeURIComponent(id));
      if (dialog.open) $("ticket-message").textContent = error.message;
      else {
        message(error.message, true);
        if (error.status === 409 || error.status === 410) await reload().catch(() => {});
      }
    } finally {
      busy = false;
      button.disabled = false;
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    data.capacity = Number(data.capacity);
    data.startsAt += "+08:00";
    data.endsAt += "+08:00";
    $("event-publish").disabled = true;
    $("publish-error").hidden = true;
    try {
      const created = await post("/api/events", data);
      form.reset();
      $("publish").open = false;
      if (location.hash === "#publish") history.replaceState(null, "", location.pathname);
      search.value = "";
      filter.value = "upcoming";
      events.push({ ...created, remaining: created.capacity });
      events.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
      render();
      message(`Published “${created.title}”. Participants can register now.`);
    } catch (error) {
      if (error.status === 403) return location.replace(login);
      $("publish-error").hidden = false;
      $("publish-error").textContent = error.fields
        ? Object.entries(error.fields).map(([key, text]) => `${form.elements[key]?.labels?.[0]?.textContent.trim() || key} — ${text}`).join(" ")
        : error.message;
    } finally {
      $("event-publish").disabled = false;
    }
  });

  $("event-list").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-register],button[data-ticket]");
    if (button) openPass(button.dataset.register || button.dataset.ticket, !!button.dataset.register, button);
  });
  $("ticket-close").addEventListener("click", () => dialog.close());
  $("ticket-refresh").addEventListener("click", (event) => openPass(ticket.eventId, false, event.currentTarget));
  $("ticket-print").addEventListener("click", () => window.print());
  dialog.addEventListener("close", () => {
    const id = ticket?.eventId;
    ticket = null;
    $("ticket-body").replaceChildren();
    $("event-list").querySelector(`[data-ticket="${id}"]`)?.focus();
  });
  $("events-logout").addEventListener("click", async () => {
    try {
      await post("/api/auth/logout", {});
      location.replace("events.html");
    } catch (error) { message(error.message, true); }
  });
  function changeView(event) {
    if (event.target === search && filter.value === "selected") filter.value = "all";
    if (filter.value !== "selected") {
      filter.querySelector('[value="selected"]')?.remove();
      $("events-login").href = login;
    }
    const url = new URL(location.href);
    if (filter.value !== "selected") url.searchParams.delete("eventId");
    if (filter.value === "mine") url.searchParams.set("view", "mine");
    else url.searchParams.delete("view");
    history.replaceState(null, "", url);
    render();
  }
  search.addEventListener("input", changeView);
  filter.addEventListener("change", changeView);
  async function refresh() {
    if (busy) return;
    $("event-refresh").disabled = true;
    message("");
    try { await reload(); }
    catch (error) { message(error.message, true); }
    finally { $("event-refresh").disabled = false; }
  }
  $("event-refresh").addEventListener("click", refresh);
  window.addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });
  refresh();
})();
