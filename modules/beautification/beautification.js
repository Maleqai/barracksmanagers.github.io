/* ============================================================
   Area Beautification — module page renderer.
   Relies on window.BeautificationLogic (beautification-logic.js).
   ============================================================ */

(function () {
  "use strict";

  const MONTH_LABELS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];

  const nextDateEl = document.getElementById("beautNextDate");
  const nextTimeEl = document.getElementById("beautNextTime");
  const nextRoomsEl = document.getElementById("beautNextRooms");
  const scheduleEl = document.getElementById("beautSchedule");

  // Today in the barracks' timezone (config.timezone), so the "next"
  // occurrence doesn't flip to the following one at 7-8 PM Eastern.
  function todayStr(timeZone) {
    return window.RosterLogic.todayStr(timeZone);
  }

  // "2026-09-11" -> "Friday, September 11, 2026"
  function formatLongDate(dateStr) {
    const d = window.RosterLogic.parseDateStr(dateStr);
    const dow = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getUTCDay()];
    return `${dow}, ${MONTH_LABELS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  }

  function escapeHtml(s) {
    const div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  }

  const myRoom = window.MyRoom ? window.MyRoom.get() : "";

  function roomPills(rooms) {
    return rooms
      .slice()
      .sort()
      .map((r) => `<span class="beaut-room-pill${r === myRoom ? " is-you" : ""}">${escapeHtml(r)}</span>`)
      .join("");
  }

  fetch("draws.json", { cache: "no-store" })
    .then((r) => r.json())
    .then((config) => {
      const today = todayStr(config.timezone);
      const schedule = window.BeautificationLogic.getSchedule(config, today, 6);
      const next = schedule[0];
      if (!next) throw new Error("no upcoming draws published yet");

      nextDateEl.textContent = formatLongDate(next.date);
      nextTimeEl.textContent = `Starts at ${window.BeautificationLogic.formatTime(config.startTime)}`;
      nextRoomsEl.innerHTML = roomPills(next.rooms);

      if (myRoom) {
        const youEl = document.getElementById("beautYou");
        const mine = schedule.find((d) => d.rooms.indexOf(myRoom) !== -1);
        youEl.textContent = mine === next
          ? `Room ${myRoom} is picked. Report at the start time.`
          : mine
            ? `Room ${myRoom} isn't picked this time. You're up ${formatLongDate(mine.date)}.`
            : `Room ${myRoom} isn't in the next ${schedule.length} draws.`;
        youEl.hidden = false;
      }

      scheduleEl.innerHTML = schedule
        .slice(1)
        .map(
          (draw) => `
          <li class="beaut-schedule-row">
            <span class="beaut-schedule-date">${formatLongDate(draw.date)}</span>
            <div class="beaut-room-pills">${roomPills(draw.rooms)}</div>
          </li>`
        )
        .join("");
    })
    .catch((err) => {
      nextDateEl.textContent = "Unavailable";
      // Serving from disk (file://) also lands here; see the README.
      scheduleEl.innerHTML = `<li class="empty-state">Couldn't load the schedule (${escapeHtml(err.message)}). Check your connection and reload.</li>`;
    });
})();
