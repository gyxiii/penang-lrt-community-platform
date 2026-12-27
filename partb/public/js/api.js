/* Shared API helper: JSON fetch, CSRF header, small formatting utilities. */
window.MC = (() => {
  function csrfToken() {
    try {
      const match = document.cookie.match(/(?:^|;\s*)mc_csrf=([^;]+)/);
      return match ? decodeURIComponent(match[1]) : "";
    } catch {
      return "";
    }
  }

  // Only the two staff pages subscribe. Messages carry no user data or tokens.
  function sessionChannel() {
    try { return new BroadcastChannel("mutiarachat-session"); }
    catch { return null; }
  }

  async function request(method, path, body, etag) {
    const headers = { Accept: "application/json" };
    if (etag) headers["If-Match"] = etag;
    if (body) headers["Content-Type"] = "application/json";
    // A form may have stayed open beyond the eight-hour cookie lifetime.
    if (method !== "GET") {
      if (!csrfToken()) await request("GET", "/api/auth/me");
      const token = csrfToken();
      if (!token) throw new Error("Allow cookies for this site, then try again.");
      headers["X-CSRF-Token"] = token;
    }

    const response = await fetch(path, {
      method,
      headers,
      credentials: "same-origin",
      body: body ? JSON.stringify(body) : undefined,
    });

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const error = new Error((payload && payload.error) || `Request failed (${response.status})`);
      error.status = response.status;
      error.fields = payload && payload.fields;
      throw error;
    }
    return payload;
  }

  function escapeHTML(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    })[char]);
  }

  function dateLabel(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${new Intl.DateTimeFormat("en-MY", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" }).format(date)}`;
  }

  function dateTimeLabel(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${new Intl.DateTimeFormat("en-MY", {
      day: "numeric", month: "short", year: "numeric",
      hour: "numeric", minute: "2-digit", timeZone: "Asia/Kuala_Lumpur",
    }).format(date)} MYT`;
  }

  function periodLabel(startDate, endDate) {
    const start = dateLabel(startDate);
    const end = dateLabel(endDate);
    if (!start) return "";
    if (!end || start === end) return `${start} (illustrative only)`;
    return `${start} – ${end} (illustrative only)`;
  }

  return {
    get: (path) => request("GET", path),
    post: (path, body) => request("POST", path, body),
    patch: (path, body, etag) => request("PATCH", path, body, etag),
    remove: (path, etag) => request("DELETE", path, undefined, etag),
    csrfToken,
    sessionChannel,
    escapeHTML,
    dateLabel,
    dateTimeLabel,
    periodLabel,
  };
})();
