/* Feedback submission, receipt and public tracking (Part B: API-backed). */
(() => {
  "use strict";
  const { get, post, escapeHTML, dateTimeLabel } = window.MC;
  const $ = (id) => document.getElementById(id);

  /* ---------------- submission form ---------------- */

  function setupForm() {
    const form = $("feedback-form");
    if (!form) return;

    const fields = ["title", "category", "area", "location", "description"];
    let photo = null;
    let photoPending = false;
    let submitting = false;

    const setError = (name, message) => {
      const slot = $(`${name}-error`);
      if (slot) {
        slot.textContent = message || "";
        slot.hidden = !message;
      }
      const input = $(`feedback-${name}`);
      if (input) {
        if (message) input.setAttribute("aria-invalid", "true");
        else input.removeAttribute("aria-invalid");
      }
    };

    fields.forEach((name) => {
      const input = $(`feedback-${name}`);
      if (!input) return;
      input.addEventListener("input", () => {
        setError(name, "");
        if (name === "description") {
          const counter = $("description-count");
          if (counter) counter.textContent = `${input.value.length.toLocaleString("en-MY")} / 1,500`;
        }
      });
    });

    const photoInput = $("feedback-photo");
    const preview = $("photo-preview");
    const image = $("photo-preview-image");
    const errorBox = $("feedback-errors");
    let selection = 0;

    function clearPhoto() {
      selection++;
      photo = null;
      photoPending = false;
      photoInput.value = "";
      image.removeAttribute("src");
      preview.hidden = true;
      setError("photo", "");
    }

    photoInput.addEventListener("change", async () => {
      const file = photoInput.files[0];
      const current = ++selection;
      photo = null;
      preview.hidden = true;
      photoPending = Boolean(file);
      setError("photo", "");
      errorBox.hidden = true;
      if (!file) return;
      try {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
          throw new Error("Choose a JPG, PNG or WebP image.");
        }
        if (file.size > 2 * 1024 * 1024) throw new Error("Choose a photo no larger than 2 MB.");
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error("This image could not be read."));
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(file);
        });
        const check = new Image();
        check.src = dataUrl;
        await check.decode();
        if (current !== selection) return;
        photo = { name: file.name, dataUrl };
        image.src = dataUrl;
        $("photo-name").textContent = file.name;
        preview.hidden = false;
      } catch (error) {
        if (current !== selection) return;
        clearPhoto();
        const message = error.name === "EncodingError" ? "This image could not be decoded." : error.message;
        setError("photo", message + " The file was removed. Choose another or submit without one.");
      } finally {
        if (current === selection) photoPending = false;
      }
    });

    $("remove-photo").addEventListener("click", () => {
      clearPhoto();
      photoInput.focus();
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting) return;

      const payload = {
        title: ($("feedback-title") || {}).value || "",
        category: ($("feedback-category") || {}).value || "",
        area: ($("feedback-area") || {}).value || "",
        location: ($("feedback-location") || {}).value || "",
        description: ($("feedback-description") || {}).value || "",
        photo,
      };

      errorBox.hidden = true;
      let firstInvalid;
      for (const name of fields) {
        const input = $(`feedback-${name}`);
        const value = payload[name].trim();
        const message = input.tagName === "SELECT"
          ? (!value ? "Choose an option." : "")
          : (value.length < input.minLength || value.length > input.maxLength
            ? `Enter between ${input.minLength} and ${input.maxLength} characters.` : "");
        setError(name, message);
        if (message && !firstInvalid) firstInvalid = input;
      }
      if (firstInvalid) {
        errorBox.textContent = "Please correct the highlighted fields.";
        errorBox.hidden = false;
        firstInvalid.focus();
        return;
      }
      if (photoPending) {
        setError("photo", "Your photo is still being checked. Please try again in a moment.");
        return;
      }

      setError("photo", "");
      const button = $("submit-feedback");
      submitting = true;
      if (button) {
        button.disabled = true;
        button.textContent = "Saving your feedback…";
      }

      try {
        const result = await post("/api/feedback", payload);
        window.location.assign(`feedback-success.html?reference=${encodeURIComponent(result.reference)}`);
      } catch (error) {
        const box = $("feedback-errors");
        if (error.fields) {
          Object.entries(error.fields).forEach(([name, message]) => setError(name, message));
          const first = Object.keys(error.fields)[0];
          const input = $(`feedback-${first}`);
          if (input) input.focus();
        }
        if (box) {
          box.textContent = error.message;
          box.hidden = false;
          if (!error.fields) box.focus();
        }
        submitting = false;
        if (button) {
          button.disabled = false;
          button.textContent = "Submit feedback →";
        }
      }
    });
  }

  /* ---------------- receipt ---------------- */

  function setupReceipt() {
    if (!$("feedback-receipt")) return;
    const reference = new URLSearchParams(location.search).get("reference");
    const unavailable = $("receipt-unavailable");

    if (!reference) {
      unavailable.hidden = false;
      return;
    }
    get(`/api/feedback/${encodeURIComponent(reference)}`)
      .then((record) => {
        $("feedback-receipt").hidden = false;
        const refField = $("receipt-reference");
        if (refField) refField.value = record.id;
        $("receipt-title").textContent = record.title;
        $("receipt-area").textContent = record.areaLabel;
        $("receipt-date").textContent = dateTimeLabel(record.createdAt);
        const status = $("receipt-status");
        if (status) {
          status.textContent = record.status;
          status.dataset.status = record.status;
        }
        const track = $("receipt-track");
        if (track) track.href = `tracking.html?reference=${encodeURIComponent(record.id)}`;
        const copy = $("copy-reference");
        if (copy) {
          copy.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(record.id);
              $("copy-status").textContent = "Reference copied.";
            } catch {
              refField.focus();
              refField.select();
              $("copy-status").textContent = "Reference selected. Use your device's copy command.";
            }
          });
        }
      })
      .catch(() => {
        if (unavailable) unavailable.hidden = false;
      });
  }

  /* ---------------- tracking ---------------- */

  function setupTracking() {
    const form = $("tracking-form");
    if (!form) return;
    const input = $("tracking-reference");

    function render(record) {
      $("report-reference").textContent = record.id;
      $("report-title").textContent = record.title;
      $("report-description").textContent = record.description;
      $("report-category").textContent = record.category;
      $("report-area").textContent = record.areaLabel;
      $("report-location").textContent = record.location;
      $("report-date").textContent = dateTimeLabel(record.createdAt);
      const status = $("report-status");
      status.textContent = record.status;
      status.dataset.status = record.status;
      const sampleStatus = document.querySelector(`[data-sample-reference="${record.id}"] .mc-status`);
      if (sampleStatus) {
        sampleStatus.textContent = record.status;
        sampleStatus.dataset.status = record.status;
      }

      const statuses = ["Submitted", "In Progress", "Responded"];
      const index = statuses.indexOf(record.status);
      $("report-steps").innerHTML = statuses.map((name, i) => {
        const cls = i < index ? "done" : i === index ? "current" : "";
        const mark = i < index ? "✓" : String(i + 1);
        return `<li class="${cls}"${i === index ? ' aria-current="step"' : ""}><span aria-hidden="true">${mark}</span>${name}</li>`;
      }).join("");

      $("report-history").innerHTML = record.history.map((entry) => `
        <li>
          <h4>${escapeHTML(entry.status)}</h4>
          <time datetime="${escapeHTML(entry.at)}">${escapeHTML(dateTimeLabel(entry.at))}</time>
          <p>${escapeHTML(entry.note)}</p>
          <small>${escapeHTML(entry.actor)}</small>
        </li>`).join("");

      const response = record.history.filter((entry) => entry.status === "Responded").pop();
      $("report-response").hidden = !response;
      $("report-response-text").textContent = response ? response.note : "";

      const photoBox = $("report-photo");
      if (photoBox) {
        photoBox.hidden = !record.photo;
        if (record.photo) {
          $("report-photo-image").src = record.photo.dataUrl;
          $("report-photo-name").textContent = record.photo.name;
        }
      }
    }

    const refreshButton = $("refresh-tracking");
    const checked = $("tracking-checked");
    let watching = null;
    let latestSearch = 0;
    function markChecked() {
      const time = new Date().toLocaleTimeString("en-MY", { timeZone: "Asia/Kuala_Lumpur" });
      checked.textContent = `Checked at ${time} MYT · Auto-refresh every 15 seconds`;
    }

    async function refresh() {
      const current = watching;
      if (!current || current.pending || document.hidden) return;
      current.pending = true;
      refreshButton.disabled = true;
      try {
        const record = await get(`/api/feedback/${encodeURIComponent(current.id)}?since=${current.count}`);
        if (current !== watching) return;
        if (!record.unchanged) {
          render(record);
          current.count = record.history.length;
          $("tracking-announcement").textContent = `Feedback updated. Current status: ${record.status}.`;
        }
        markChecked();
      } catch {
        if (current === watching) checked.textContent = "Showing the last known status. Could not refresh. Retrying shortly.";
      } finally {
        current.pending = false;
        if (current === watching) refreshButton.disabled = false;
      }
    }
    refreshButton.addEventListener("click", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.setInterval(refresh, 15000);

    function clearResult() {
      watching = null;
      latestSearch++;
      $("tracking-result").hidden = true;
      $("tracking-empty").hidden = true;
      $("tracking-error").hidden = true;
      $("tracking-announcement").textContent = "";
      input.removeAttribute("aria-invalid");
      if (location.search) {
        const url = new URL(location.href);
        url.searchParams.delete("reference");
        history.replaceState(null, "", url);
      }
    }

    async function search() {
      clearResult();
      const requestId = latestSearch;
      const reference = (input.value || "").trim().toUpperCase();
      input.value = reference;
      const errorBox = $("tracking-error");
      const announce = $("tracking-announcement");
      const url = new URL(location.href);

      if (!/^MC-FB-[A-Z0-9-]{3,32}$/.test(reference)) {
        if (errorBox) {
          errorBox.textContent = reference
            ? "Enter a valid feedback reference, for example MC-FB-DEMO-002."
            : "Enter your feedback reference.";
          errorBox.hidden = false;
        }
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }

      try {
        const record = await get(`/api/feedback/${encodeURIComponent(reference)}`);
        if (requestId !== latestSearch) return;
        render(record);
        watching = { id: record.id, count: record.history.length, pending: false };
        refreshButton.disabled = false;
        markChecked();
        $("tracking-result").hidden = false;
        url.searchParams.set("reference", record.id);
        history.replaceState(null, "", url);
        if (announce) announce.textContent = `Feedback found. Current status: ${record.status}.`;
        $("tracking-result").focus({ preventScroll: true });
        $("tracking-result").scrollIntoView({ block: "start", behavior: "instant" });
      } catch (error) {
        if (requestId !== latestSearch) return;
        if (error.status === 404) {
          $("tracking-empty").hidden = false;
          if (announce) announce.textContent = "No matching feedback found.";
        } else if (errorBox) {
          errorBox.textContent = error.message;
          errorBox.hidden = false;
        }
      }
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      search();
    });
    input.addEventListener("input", clearResult);
    document.querySelectorAll("[data-sample-reference]").forEach((button) => {
      button.addEventListener("click", () => {
        input.value = button.dataset.sampleReference;
        search();
      });
    });

    const requested = new URLSearchParams(location.search).get("reference");
    if (requested) {
      input.value = requested;
      search();
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    setupForm();
    setupReceipt();
    setupTracking();
  });
})();
