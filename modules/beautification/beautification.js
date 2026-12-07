/* ============================================================
   Area Beautification — module page renderer.
   Relies on window.Barracks (core.js), window.BeautificationLogic
   (beautification-logic.js) and window.MyRoom.
   ============================================================ */

(function () {
  "use strict";

  const UPCOMING_DRAWS = 6;

  const B = window.Barracks;
  const BL = window.BeautificationLogic;

  const nextDateEl = document.getElementById("beautNextDate");
  const nextTimeEl = document.getElementById("beautNextTime");
  const nextRoomsEl = document.getElementById("beautNextRooms");
  const scheduleEl = document.getElementById("beautSchedule");

  function formatLongDate(dateStr) {
    return B.formatDate(dateStr, "long");
  }

  const myRoom = window.MyRoom ? window.MyRoom.get() : "";

  function roomPills(rooms) {
    return rooms
      .slice()
      .sort()
      .map((r) => `<span class="beaut-room-pill${r === myRoom ? " is-you" : ""}">${B.escapeHtml(r)}</span>`)
      .join("");
  }

  B.loadBuilding("../../")
    .then((building) => {
      B.renderBuildingSwitch(building);
      return B.fetchJson(building.data("beautification", "draws.json"));
    })
    .then((draws) => {
      // Today in the barracks' timezone, so the "next" draw doesn't flip
      // to the following one at 7-8 PM Eastern.
      const today = B.today(draws.timezone);
      const schedule = BL.getSchedule(draws, today, UPCOMING_DRAWS);
      const next = schedule[0];
      if (!next) throw new Error("no upcoming draws published yet");

      nextDateEl.textContent = formatLongDate(next.date);
      nextTimeEl.textContent = `Starts at ${B.formatClock(draws.startTime)}`;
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
      scheduleEl.innerHTML = `<li class="empty-state">Couldn't load the schedule (${B.escapeHtml(err.message)}). Check your connection and reload.</li>`;
    });
})();
