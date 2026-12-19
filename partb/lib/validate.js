"use strict";
/* Server-side input validation. Everything the client sends is treated as untrusted text. */

const AREAS = Object.freeze({
  "george-town": "George Town",
  gelugor: "Gelugor",
  "bayan-lepas": "Bayan Lepas",
});

const CATEGORIES = Object.freeze([
  "Noise",
  "Road access",
  "Pedestrian access",
  "Business access",
  "Safety concern",
  "Other",
]);

const STATUSES = Object.freeze(["Submitted", "In Progress", "Responded"]);

const NOTICE_TYPES = Object.freeze([
  "Road access",
  "Pedestrian access",
  "Construction schedule",
  "General update",
]);

class ValidationError extends Error {
  constructor(fields) {
    super("Validation failed");
    this.name = "ValidationError";
    this.fields = fields;
  }
}

function text(value, field, { min = 1, max = 255, errors }) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (raw.length < min) errors[field] = `Please enter at least ${min} characters.`;
  else if (raw.length > max) errors[field] = `Please use at most ${max} characters.`;
  return raw;
}

function oneOf(value, allowed, field, errors) {
  if (!allowed.includes(value)) errors[field] = "Choose one of the listed options.";
  return value;
}

function validateFeedback(input = {}) {
  const errors = {};
  const title = text(input.title, "title", { min: 5, max: 100, errors });
  const location = text(input.location, "location", { min: 5, max: 150, errors });
  const description = text(input.description, "description", { min: 20, max: 1500, errors });
  const category = oneOf(input.category, CATEGORIES, "category", errors);
  const area = oneOf(input.area, Object.keys(AREAS), "area", errors);

  let photo = null;
  if (input.photo) {
    const dataUrl = String(input.photo.dataUrl || "");
    const name = String(input.photo.name || "").slice(0, 120);
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
      errors.photo = "Choose a JPG, PNG or WebP image.";
    } else if (dataUrl.length > 2_800_000) {
      errors.photo = "Choose a photo no larger than 2 MB.";
    } else {
      photo = { name, dataUrl };
    }
  }

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { title, location, description, category, area, photo };
}

function validateStatusUpdate(input = {}) {
  const errors = {};
  const status = oneOf(input.status, STATUSES, "status", errors);
  const note = text(input.note, "note", { min: 1, max: 1500, errors });
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { status, note };
}

function validateEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160 ? email : null;
}

function validatePassword(value) {
  const password = String(value || "");
  return password.length >= 8 && password.length <= 200 ? password : null;
}

module.exports = {
  AREAS,
  CATEGORIES,
  STATUSES,
  NOTICE_TYPES,
  ValidationError,
  validateFeedback,
  validateStatusUpdate,
  validateEmail,
  validatePassword,
};
