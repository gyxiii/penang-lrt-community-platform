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
    const dataUrl = typeof input.photo.dataUrl === "string" ? input.photo.dataUrl : "";
    const name = String(input.photo.name || "").slice(0, 120);
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
    const bytes = match && Buffer.from(match[2], "base64");
    if (!match || bytes.toString("base64") !== match[2] || !matchesImageType(bytes, match[1])) {
      errors.photo = "Choose a JPG, PNG or WebP image.";
    } else if (bytes.length > 2 * 1024 * 1024) {
      errors.photo = "Choose a photo no larger than 2 MB.";
    } else {
      photo = { name, dataUrl };
    }
  }

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { title, location, description, category, area, photo };
}

// Check magic bytes as well as the declared MIME type and decoded file size.
function matchesImageType(bytes, type) {
  if (type === "png") return bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
  if (type === "jpeg") return bytes.subarray(0, 3).toString("hex") === "ffd8ff";
  return bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP";
}

function calendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateAnnouncement(body) {
  const errors = {};
  const title = text(body.title, "title", { min: 5, max: 120, errors });
  const type = oneOf(body.type, NOTICE_TYPES, "type", errors);
  const area = oneOf(body.area, Object.keys(AREAS), "area", errors);
  const impact = text(body.impact, "impact", { min: 10, max: 600, errors });
  const access = text(body.access, "access", { min: 5, max: 600, errors });
  const { startDate, endDate, location } = body;
  if (!calendarDate(startDate)) errors.startDate = "Choose a valid start date.";
  if (!calendarDate(endDate) || endDate < startDate) errors.endDate = "Choose a valid date on or after the start date.";
  const locationId = body.locationId ?? "";
  if (typeof locationId !== "string" || (location && locationId)) errors.locationId = "Select one location or enter new coordinates.";
  let site = null;
  if (location != null) {
    const name = text(location.name, "name", { min: 2, max: 80, errors });
    const { lat, lng } = location;
    if (!Number.isFinite(lat) || Math.abs(lat) > 90) errors.lat = "Latitude must be between -90 and 90.";
    if (!Number.isFinite(lng) || Math.abs(lng) > 180) errors.lng = "Longitude must be between -180 and 180.";
    site = { name, lat, lng };
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { title, type, area, impact, access, startDate, endDate, locationId, site };
}

function validateStatusUpdate(input = {}) {
  const errors = {};
  const status = oneOf(input.status, STATUSES, "status", errors);
  const note = text(input.note, "note", { min: 1, max: 1500, errors });
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { status, note };
}

function validateEmail(value) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160 ? email : null;
}

function validatePassword(value) {
  const password = typeof value === "string" ? value : "";
  return password.length >= 8 && password.length <= 200 ? password : null;
}

module.exports = {
  AREAS,
  CATEGORIES,
  STATUSES,
  NOTICE_TYPES,
  ValidationError,
  validateFeedback,
  validateAnnouncement,
  validateStatusUpdate,
  validateEmail,
  validatePassword,
};
