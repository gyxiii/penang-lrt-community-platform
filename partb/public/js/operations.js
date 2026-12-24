/* Event attendance and committee work, backed by the same records as the reports. */
(() => {
  "use strict";
  const { get, post, patch, dateLabel, dateTimeLabel, escapeHTML: safe } = window.MC;
  const $ = (id) => document.getElementById(id);
  const picker = $("op-event");
  let manager = false;
  let people = [];
  let listVersion = 0;

  function message(id, text, error = false) {
    const box = $(id);
    box.textContent = text;
    box.hidden = !text;
    box.dataset.error = String(error);
  }

  function report(error, id = "op-error") {
    if ([401, 403].includes(error.status)) {
      location.replace("login.html?next=/operations.html");
      return;
    }
    message(id, error.message, true);
  }

  function refreshReports() {
    window.dispatchEvent(new Event("operations-changed"));
  }

  function owners(select, value) {
    const options = people.map((p) => new Option(`${p.name} · ${p.role} (#${p.id})`, p.id));
    select.replaceChildren(new Option("Choose a member", ""), ...options);
    if (people.some((p) => p.id === value)) select.value = String(value);
  }

  function taskCard(task) {
    const card = document.createElement("article");
    card.className = "op-task";
    const late = task.progress < 100 && Date.now() >= Date.parse(task.dueDate + "T23:59:59.999+08:00");
    card.innerHTML = `
      <div class="op-line">
        <span class="tag">${safe(task.category)}</span>
        <span class="op-status">${safe(task.status)} · ${task.progress}%</span>
        <progress max="100" value="${task.progress}" aria-label="Task progress"></progress>
        ${late ? '<strong class="op-late">Overdue</strong>' : ""}
      </div>
      <h3>${safe(task.title)}</h3>
      <p>${safe(task.assignee)} · Due ${safe(dateLabel(task.dueDate))} · Updated ${safe(dateTimeLabel(task.updatedAt))}</p>
      ${task.details ? `<p>${safe(task.details)}</p>` : ""}`;
    if (!manager) return card;

    const form = document.createElement("form");
    form.className = "op-line";
    form.setAttribute("aria-label", "Update " + task.title);
    form.innerHTML = `
      <label class="field">Assigned to<select name="assignedTo" required></select></label>
      <label class="field">Due date<input name="dueDate" type="date" max="9999-12-31" required></label>
      <label class="field">Progress (%)<input name="progress" type="number" min="0" max="100" step="1" required></label>
      <button class="button button-secondary" type="submit">Save changes</button>
      ${task.progress === 100 ? "" : '<button class="button button-primary" type="submit" value="finish">Mark complete</button>'}`;
    owners(form.elements.assignedTo, task.assignedTo);
    form.elements.dueDate.value = task.dueDate;
    form.elements.progress.value = task.progress;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const progress = event.submitter?.value === "finish" ? 100 : Number(form.elements.progress.value);
      const assignedTo = Number(form.elements.assignedTo.value);
      const dueDate = form.elements.dueDate.value;
      const changes = {};
      if (progress !== task.progress) changes.progress = progress;
      if (assignedTo !== task.assignedTo) changes.assignedTo = assignedTo;
      if (dueDate !== task.dueDate) changes.dueDate = dueDate;
      if (!Object.keys(changes).length) return message("task-result", "No changes to save.");
      await saveTask(form, () => patch(`/api/tasks/${task.id}`, changes));
    });
    card.append(form);
    return card;
  }

  async function loadTasks() {
    const version = ++listVersion;
    const tasks = await get("/api/tasks?eventId=" + encodeURIComponent(picker.value));
    if (version !== listVersion) return;
    const complete = tasks.filter((t) => t.progress === 100).length;
    $("task-count").textContent = `${complete} of ${tasks.length} complete`;
    $("task-list").replaceChildren(...tasks.map(taskCard));
    if (!tasks.length) $("task-list").textContent = "No tasks assigned for this event yet.";
  }

  async function saveTask(form, send) {
    const buttons = [...form.querySelectorAll("button")];
    if (buttons[0].disabled) return;
    buttons.forEach((button) => { button.disabled = true; });
    const eventId = picker.value;
    try {
      const saved = await send();
      refreshReports();
      if (picker.value !== eventId) return;
      if (form.id === "task-form") {
        form.reset();
        $("task-editor").open = false;
      }
      message("task-result", `Saved ${saved.title} · ${saved.assignee} · ${saved.status} (${saved.progress}%).`);
      await loadTasks().catch((e) => report(e));
    } catch (error) {
      report(error, "task-result");
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  }

  // Decode locally. Only the e-pass token is sent after the staff member confirms.
  function scan(source, width, height, limit) {
    const scale = Math.min(1, limit / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const code = window.jsQR(pixels.data, pixels.width, pixels.height);
    return code && /^[A-Za-z0-9_-]{32}$/.test(code.data) ? code.data : null;
  }

  async function decodeQr(file) {
    if (!window.jsQR || !window.createImageBitmap) throw new Error("Image reading is unavailable. Paste the ticket code instead.");
    if (file.size > 10 * 1024 * 1024) throw new Error("Choose a ticket image under 10 MB.");
    const source = await createImageBitmap(file);
    try {
      const code = scan(source, source.width, source.height, 1800);
      if (!code) throw new Error("No valid e-pass found. Try a clearer image or paste the ticket code.");
      return code;
    } finally {
      source.close();
    }
  }

  function setupCamera(token) {
    const camera = $("camera-toggle");
    const preview = $("qr-preview");
    const controls = [$("qr-file"), token, $("checkin-submit")];
    let timer;
    let active = false;
    let sequence = 0;
    function stop(text = "") {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      preview.srcObject?.getTracks().forEach((track) => track.stop());
      preview.srcObject = null;
      preview.hidden = true;
      camera.textContent = "Scan with camera";
      camera.setAttribute("aria-expanded", "false");
      controls.forEach((el) => { el.disabled = false; });
      message("checkin-result", text);
    }
    camera.addEventListener("click", async () => {
      if (active) return stop();
      const attempt = ++sequence;
      active = true;
      token.value = "";
      camera.textContent = "Stop camera";
      camera.setAttribute("aria-expanded", "true");
      controls.forEach((el) => { el.disabled = true; });
      message("checkin-result", "Point the camera at the e-pass QR code.");
      const failed = () => stop("Camera unavailable. Choose an image or paste the ticket code.");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (!active || attempt !== sequence) return stream.getTracks().forEach((track) => track.stop());
        preview.srcObject = stream;
        preview.hidden = false;
        await preview.play();
        const read = () => {
          if (!active || attempt !== sequence) return;
          try {
            const data = preview.readyState >= 2 && scan(preview, preview.videoWidth, preview.videoHeight, 850);
            if (data) {
              token.value = data;
              stop("QR code read. Confirm the event and select Check in.");
            } else {
              timer = setTimeout(read, 240);
            }
          } catch { failed(); }
        };
        read();
      } catch { if (attempt === sequence) failed(); }
    });
    picker.addEventListener("change", () => stop());
    window.addEventListener("pagehide", () => stop());
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  }

  function setupManager() {
    owners($("task-assignee"));
    $("task-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const data = {
        eventId: Number(picker.value), title: $("task-title").value, category: $("task-category").value,
        details: $("task-details").value, assignedTo: Number($("task-assignee").value), dueDate: $("task-due").value
      };
      saveTask(event.currentTarget, () => post("/api/tasks", data));
    });
    const token = $("checkin-token");
    const file = $("qr-file");
    const submit = $("checkin-submit");
    const camera = $("camera-toggle");
    setupCamera(token);
    file.addEventListener("change", async () => {
      const image = file.files[0];
      if (!image) return;
      token.value = "";
      camera.disabled = file.disabled = token.disabled = submit.disabled = true;
      message("checkin-result", "Reading QR code…");
      try {
        const code = await decodeQr(image);
        if (file.files[0] !== image) return;
        token.value = code;
        message("checkin-result", "QR code read. Confirm the event and select Check in.");
      } catch (error) {
        message("checkin-result", error.name === "InvalidStateError" ? "Choose a valid ticket image." : error.message, true);
      } finally {
        file.value = "";
        camera.disabled = file.disabled = token.disabled = submit.disabled = false;
      }
    });
    $("checkin-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      camera.disabled = file.disabled = token.disabled = submit.disabled = picker.disabled = true;
      try {
        const result = await post("/api/events/check-in", { eventId: Number(picker.value), token: token.value.trim() });
        message("checkin-result", `Checked in ${result.name} · ${result.title} · ${dateTimeLabel(result.checkedInAt)}`);
        token.value = "";
        refreshReports();
      } catch (error) {
        report(error, "checkin-result");
      } finally {
        camera.disabled = file.disabled = token.disabled = submit.disabled = picker.disabled = false;
        token.focus();
      }
    });
  }

  async function init() {
    const { user } = await get("/api/auth/me");
    if (!user || !["staff", "admin", "reviewer"].includes(user.role)) {
      location.replace(user ? "events.html?access=operations" : "login.html?next=/operations.html");
      return;
    }
    manager = user.role !== "reviewer";
    if (!manager && new URLSearchParams(location.search).get("access") === "admin") {
      message("op-error", "Reviewers can read event tasks and reports here. The dashboard is for project staff and administrators.");
    }
    $("op-identity").textContent = `${user.name} · ${user.role}`;
    $("reviewer-note").hidden = manager;
    $("op-logout").addEventListener("click", async () => {
      try {
        await post("/api/auth/logout", {});
        location.replace("login.html");
      } catch (error) { report(error); }
    });
    const [events, assignees] = await Promise.all([get("/api/events"), manager ? get("/api/tasks/assignees") : []]);
    picker.replaceChildren(...events.map((e) => new Option(`${e.title} · ${dateTimeLabel(e.startsAt)}`, e.id)));
    if (!events.length) {
      picker.add(new Option("No events available", ""));
      message("op-error", "Publish an event before assigning tasks.");
      return;
    }
    const requested = new URLSearchParams(location.search).get("eventId");
    if (events.some((e) => String(e.id) === requested)) picker.value = requested;
    if (manager) {
      function showWindow() {
        const event = events.find(e => String(e.id) === picker.value);
        $("checkin-window").textContent = `Check-in window: ${dateTimeLabel(event.startsAt)} – ${dateTimeLabel(event.endsAt)}. Only tickets for this session are accepted.`;
      }
      showWindow();
      picker.addEventListener("change", showWindow);
      people = assignees;
      setupManager();
      document.querySelectorAll("[data-manager]").forEach((el) => { el.hidden = false; });
    }
    picker.addEventListener("change", () => {
      $("task-form").reset();
      $("checkin-form").reset();
      message("checkin-result", "");
      message("task-result", "");
      $("task-count").textContent = "";
      $("task-list").replaceChildren();
      loadTasks().catch((e) => report(e));
    });
    await loadTasks();
    if (["#tasks", "#check-in", "#event-analytics"].includes(location.hash)) {
      $(location.hash.slice(1)).scrollIntoView();
    }
  }

  document.addEventListener("DOMContentLoaded", () => init().catch((e) => report(e)));
  window.addEventListener("pageshow", (event) => { if (event.persisted) location.reload(); });
})();
