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
    if (photoInput) {
      photoInput.addEventListener("change", async () => {
        const file = photoInput.files && photoInput.files[0];
        photo = null;
        photoPending = Boolean(file);
        setError("photo", "");
        if (preview) preview.hidden = true;
        if (!file) return;
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
          setError("photo", "Choose a JPG, PNG or WebP image.");
          return;
        }
        if (file.size > 2 * 1024 * 1024) {
          setError("photo", "Choose a photo no larger than 2 MB.");
          return;
        }
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error("This image could not be read."));
            reader.onload = () => resolve(reader.result);
            reader.readAsDataURL(file);
          });
          photo = { name: file.name, dataUrl };
          if (preview) preview.hidden = false;
          const image = $("photo-preview-image");
          if (image) image.src = dataUrl;
          const label = $("photo-name");
          if (label) label.textContent = file.name;
        } catch (error) {
          setError("photo", error.message);
        } finally {
          photoPending = false;
        }
      });
    }

    const removePhoto = $("remove-photo");
    if (removePhoto) {
      removePhoto.addEventListener("click", () => {
        photo = null;
        if (photoInput) photoInput.value = "";
        if (preview) preview.hidden = true;
        setError("photo", "");
      });
    }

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

      fields.forEach((name) => setError(name, ""));
      if (photoPending) {
        setError("photo", "Your photo is still being checked. Please try again in a moment.");
        return;
      }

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
          box.focus();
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

    get(`/api/feedback/${encodeURIComponent(reference || "")}`)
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

    async function search(focus = true) {
      const reference = (input.value || "").trim().toUpperCase();
      input.value = reference;
      ["tracking-result", "tracking-empty", "tracking-error"].forEach((id) => {
        const el = $(id);
        if (el) el.hidden = true;
      });
      const errorBox = $("tracking-error");
      const announce = $("tracking-announcement");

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
        render(record);
        $("tracking-result").hidden = false;
        const url = new URL(location.href);
        url.searchParams.set("reference", record.id);
        history.replaceState(null, "", url);
        if (announce) announce.textContent = `Feedback found. Current status: ${record.status}.`;
        if (focus) $("tracking-result").focus();
      } catch (error) {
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
    input.addEventListener("input", () => {
      const box = $("tracking-error");
      if (box) box.hidden = true;
      input.removeAttribute("aria-invalid");
    });
    document.querySelectorAll("[data-sample-reference]").forEach((button) => {
      button.addEventListener("click", () => {
        input.value = button.dataset.sampleReference;
        search();
      });
    });

    const requested = new URLSearchParams(location.search).get("reference");
    if (requested) {
      input.value = requested;
      search(false);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    setupForm();
    setupReceipt();
    setupTracking();
  });
})();
