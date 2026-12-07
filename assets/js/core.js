/* ============================================================
   Shared helpers for every page: dates, formatting, DOM building
   and data loading. Load this first, before any other script on
   the page:

     <script src="../../assets/js/core.js"></script>

   Everything is on window.Barracks. Pages and module logic files
   use these instead of writing their own copies, so a fix here
   (say, to how "today" is worked out) reaches every page at once.
   See docs/CODING_STANDARD.md.
   ============================================================ */

(function (global) {
  "use strict";

  const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const short = (name) => name.slice(0, 3);

  // ------------------------------------------------------------ dates
  //
  // Dates are "YYYY-MM-DD" strings everywhere (data files, function
  // arguments, Map keys). They sort and compare correctly as plain
  // strings. When a Date object is needed for day-of-week or month math
  // it is UTC midnight, so the viewer's own timezone never shifts it.

  // "YYYY-MM-DD" -> Date at UTC midnight.
  function parseDate(dateStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }

  // Date (read in UTC) -> "YYYY-MM-DD".
  function toDateStr(date) {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, "0");
    const d = String(date.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  // Today's date as "YYYY-MM-DD" in the barracks' timezone (an IANA name
  // like "America/New_York", from modules/roster/rooms.json "timezone").
  // Never use the UTC date for "today": it rolls over at 7-8 PM Eastern.
  // Falls back to the viewer's local date if no timezone is configured or
  // the browser doesn't know it. Call it each time instead of caching it,
  // so a page left open overnight still knows what day it is.
  function today(timeZone, now) {
    const date = now || new Date();
    if (timeZone) {
      try {
        const parts = new Intl.DateTimeFormat("en-US", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).formatToParts(date);
        const get = (type) => parts.find((p) => p.type === type).value;
        return `${get("year")}-${get("month")}-${get("day")}`;
      } catch (e) {
        // Unknown timezone -- fall through to the viewer's local date.
      }
    }
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function addDays(dateStr, n) {
    const d = parseDate(dateStr);
    d.setUTCDate(d.getUTCDate() + n);
    return toDateStr(d);
  }

  function daysBetween(fromStr, toStr) {
    return Math.round((parseDate(toStr) - parseDate(fromStr)) / 86400000);
  }

  // Accepts a "YYYY-MM-DD" string or a UTC Date.
  function isWeekday(date) {
    const dow = (typeof date === "string" ? parseDate(date) : date).getUTCDay(); // 0 = Sun
    return dow >= 1 && dow <= 5;
  }

  // "Monday" ... for a "YYYY-MM-DD" date. Matches the day keys in
  // modules/roster/tasks.json.
  function dayName(dateStr) {
    return DAY_NAMES[parseDate(dateStr).getUTCDay()];
  }

  // ------------------------------------------------------- formatting

  // One place for every date format the site shows, so the same date
  // reads the same way on every page:
  //   "weekdayShort" Tue, Dec 8
  //   "weekday"      Tuesday, Dec 8
  //   "weekdayLong"  Tuesday, December 8
  //   "short"        Dec 8
  //   "medium"       Dec 8, 2026
  //   "long"         Tuesday, December 8, 2026
  function formatDate(dateStr, style) {
    const d = parseDate(dateStr);
    const day = DAY_NAMES[d.getUTCDay()];
    const month = MONTH_NAMES[d.getUTCMonth()];
    const date = d.getUTCDate();
    const year = d.getUTCFullYear();
    switch (style) {
      case "weekdayShort": return `${short(day)}, ${short(month)} ${date}`;
      case "weekday": return `${day}, ${short(month)} ${date}`;
      case "weekdayLong": return `${day}, ${month} ${date}`;
      case "short": return `${short(month)} ${date}`;
      case "medium": return `${short(month)} ${date}, ${year}`;
      case "long": return `${day}, ${month} ${date}, ${year}`;
      default: throw new Error(`Unknown date style "${style}"`);
    }
  }

  // "December 2026" for a month grid header. month is 0-indexed.
  function formatMonth(year, month) {
    return `${MONTH_NAMES[month]} ${year}`;
  }

  // A Google Sheet timestamp ("2026-12-07T09:14:00", no timezone suffix)
  // -> "9:14 AM". The Sheet is set to the barracks' timezone and JS reads a
  // suffix-less timestamp as the viewer's local time, so this is right for
  // anyone viewing from the same timezone as the barracks.
  function formatTimestamp(isoTimestamp) {
    const d = new Date(isoTimestamp);
    if (isNaN(d.getTime())) return isoTimestamp;
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  // "07:00" -> "7:00 AM"
  function formatClock(hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    const period = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(m).padStart(2, "0")} ${period}`;
  }

  function plural(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
  }

  // -------------------------------------------------------------- DOM

  // Escapes text for use anywhere in an HTML string, attribute values
  // included. Every value interpolated into innerHTML goes through this,
  // even ones that "can't" contain markup: some data comes straight from
  // public Google Form answers.
  function escapeHtml(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Creates an element with an optional class and text (set as
  // textContent, so it never needs escaping).
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== null && text !== undefined) node.textContent = text;
    return node;
  }

  // A link that opens in a new tab (Google Forms and other outside sites).
  function externalLink(href, label, className) {
    const a = el("a", className, label);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    return a;
  }

  // ------------------------------------------------------------- data

  // Fetches a JSON data file, skipping the browser cache (the data
  // workflows republish these files every hour). Rejects with a readable
  // message on a missing file instead of a JSON parse error.
  function fetchJson(path) {
    return fetch(path, { cache: "no-store" }).then((r) => {
      if (!r.ok) throw new Error(`${path}: ${r.status} ${r.statusText || "error"}`);
      return r.json();
    });
  }

  // ------------------------------------------------------------ rooms

  // site-data/registry.json is the room list every module shares, with
  // each room's vacant/renovation periods (data/room-status.csv). Pages
  // that show a room load it optionally: an old cached page or a missing
  // file just means no status badges.
  const REGISTRY_PATH = "site-data/registry.json";

  // The vacant/renovation period covering room on dateStr, or null:
  // { room, floor, status: "vacant" | "renovation", from, until, note }.
  // An "until" of "" means no end date yet.
  function roomStatusOn(registry, room, dateStr) {
    const periods = (registry && registry.roomStatus) || [];
    return periods.find((p) => p.room === room && p.from <= dateStr && (!p.until || dateStr <= p.until)) || null;
  }

  // "Vacant" / "Under renovation", plus "until Dec 31" when it has an end.
  function roomStatusLabel(period) {
    if (!period) return "";
    const name = period.status === "renovation" ? "Under renovation" : "Vacant";
    return period.until ? `${name} until ${formatDate(period.until, "short")}` : name;
  }

  // What a resident pastes into an ArMA work order so it reaches the right
  // room: "Building 25412, Room 106".
  function workOrderLocation(registry, room) {
    const building = registry && registry.building;
    return building && building.name ? `${building.name}, Room ${room}` : `Room ${room}`;
  }

  // The ArMA link from data/workorders-config.json, or "" when it's off.
  function workOrderUrl(registry) {
    return (registry && registry.workOrders && registry.workOrders.armaUrl) || "";
  }

  global.Barracks = {
    REGISTRY_PATH,
    workOrderLocation,
    workOrderUrl,
    roomStatusOn,
    roomStatusLabel,
    DAY_NAMES,
    MONTH_NAMES,
    parseDate,
    toDateStr,
    today,
    addDays,
    daysBetween,
    isWeekday,
    dayName,
    formatDate,
    formatMonth,
    formatTimestamp,
    formatClock,
    plural,
    escapeHtml,
    el,
    externalLink,
    fetchJson,
  };
})(typeof window !== "undefined" ? window : globalThis);
