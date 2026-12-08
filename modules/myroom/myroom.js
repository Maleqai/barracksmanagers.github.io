/* ============================================================
   My Room — one resident's view: today's status, missed duties
   they can still make up, their next cleaning days (with that
   day's checklist), beautification picks, and leave/TDY.
   Relies on window.Barracks (core.js), window.RosterLogic,
   window.BeautificationLogic and window.MyRoom.

   The room number is remembered in localStorage on this device
   only. ?room=212 in the URL opens straight to that room (handy
   for a QR code on a door).
   ============================================================ */

(function () {
  "use strict";

  const NEXT_DUTY_COUNT = 3;
  const UPCOMING_DRAWS = 6;

  const B = window.Barracks;
  const RL = window.RosterLogic;
  const BL = window.BeautificationLogic;
  const el = B.el;
  const form = document.getElementById("roomForm");
  const input = document.getElementById("roomInput");
  const roomError = document.getElementById("roomError");
  const view = document.getElementById("roomView");

  let data = null; // everything fetched, once

  // ---------------------------------------------------------------- helpers

  function formatDay(dateStr) {
    return B.formatDate(dateStr, "weekday");
  }

  function link(href, label, className) {
    return B.externalLink(href, label, className || "mark-done-btn");
  }

  function row(className, boldText, restText, action) {
    const li = el("li", className);
    li.appendChild(el("strong", null, boldText));
    if (restText) li.appendChild(document.createTextNode(" " + restText));
    if (action) {
      li.appendChild(document.createTextNode(" "));
      li.appendChild(action);
    }
    return li;
  }


  // --------------------------------------------------------------- sections

  function renderToday(room, floor, today) {
    const list = document.getElementById("todayList");
    list.innerHTML = "";
    const outOfService = B.roomStatusOn(data.registry, room, today);
    if (outOfService) {
      // Vacant and renovation rooms are left out of cleaning and grounds
      // rotations (scripts/build_schedules.py), so say why there's no duty.
      list.appendChild(row("today-status-row is-out-of-service", `${B.roomStatusLabel(outOfService)}:`,
        "this room has no cleaning or grounds duty while it lasts."));
    }
    const onDuty = RL.getAssignmentForFloor(today, data.rooms, data.schedule, floor);
    const unavailable = RL.getUnavailability(data.unavailabilityIndex, room, today);

    if (!onDuty || onDuty.room !== room) {
      list.appendChild(row("today-status-row", "Today:", "you're not on cleaning duty."));
    } else if (unavailable) {
      list.appendChild(row("today-status-row is-unavailable", "Today:",
        `you're on duty, but reported leave or TDY through ${formatDay(unavailable.endDate)}.`));
    } else {
      const done = RL.getCompletion(data.completionsIndex, room, today);
      if (done) {
        list.appendChild(row("today-status-row is-done", "Today:", `✓ duty done at ${B.formatTimestamp(done.timestamp)}.`));
      } else {
        const href = RL.buildReportUrl(data.completions, floor, today);
        list.appendChild(row("today-status-row is-pending", "Today:", `you're on duty for ${floor}.`,
          href ? link(href, "Mark done") : null));
      }
    }
  }

  function renderMissed(room, today) {
    const card = document.getElementById("missedCard");
    const list = document.getElementById("missedList");
    list.innerHTML = "";
    const missed = RL.getMissedDuties(
      data.rooms, data.schedule, data.completions, data.completionsIndex, data.unavailabilityIndex, today
    ).filter((m) => m.room === room);
    card.hidden = missed.length === 0;
    missed.forEach((m) => {
      const href = RL.buildReportUrl(data.completions, m.floor, m.date);
      list.appendChild(row("today-status-row is-missed", formatDay(m.date) + ":", "not reported done.",
        href ? link(href, "Report made up") : null));
    });
  }

  function renderNextDuties(room, today) {
    const list = document.getElementById("nextDuties");
    list.innerHTML = "";
    const upcoming = RL.dutyDays(data.schedule, room).filter((d) => d > today).slice(0, NEXT_DUTY_COUNT);
    if (upcoming.length === 0) {
      list.appendChild(el("li", "empty-state",
        "No more cleaning days posted yet. The schedule is posted through the end of next month."));
      return;
    }
    upcoming.forEach((dateStr) => {
      const li = el("li", "myroom-duty");
      li.appendChild(el("strong", null, formatDay(dateStr)));
      const away = RL.getUnavailability(data.unavailabilityIndex, room, dateStr);
      if (away) li.appendChild(el("span", "mini-unavailable", " (you reported leave or TDY)"));
      const tasks = (data.tasks.tasks || {})[B.dayName(dateStr)] || [];
      if (tasks.length) {
        const ul = el("ul", "myroom-task-list");
        tasks.forEach((t) => ul.appendChild(el("li", null, t)));
        li.appendChild(ul);
      }
      list.appendChild(li);
    });
  }

  function renderBeautification(room, today) {
    const status = document.getElementById("beautStatus");
    const upcoming = BL.getSchedule(data.draws, today, UPCOMING_DRAWS);
    const mine = upcoming.find((d) => d.rooms.indexOf(room) !== -1);
    const last = BL.getPast(data.draws, today, 1000).find((d) => d.rooms.indexOf(room) !== -1);
    const time = data.draws.startTime ? ` at ${B.formatClock(data.draws.startTime)}` : "";

    let text = mine
      ? `You're picked for ${formatDay(mine.date)}${time}.`
      : `You're not in the next ${upcoming.length} draws.`;
    if (last) text += ` Last picked ${formatDay(last.date)}.`;
    else if (!mine) text += " You haven't been picked yet.";
    if (mine && mine !== upcoming[0]) {
      text += " Upcoming picks can still change if the room list or leave reports change.";
    }
    status.textContent = text;
  }

  function renderLeave(room, today) {
    const list = document.getElementById("leaveList");
    list.innerHTML = "";
    const ranges = RL.getUpcomingUnavailability(data.unavailability, today).filter((u) => u.room === room);
    if (ranges.length === 0) {
      list.appendChild(el("li", "empty-state", "No leave or TDY reported for your room."));
    }
    ranges.forEach((u) => {
      list.appendChild(row("today-status-row is-unavailable",
        `${formatDay(u.startDate)} to ${formatDay(u.endDate)}`, u.note || ""));
    });
    const report = document.getElementById("leaveReport");
    report.innerHTML = "";
    if (data.unavailability.formUrl) {
      report.appendChild(link(data.unavailability.formUrl, "Report leave or TDY", "report-unavailable-btn"));
    }
  }

  // Broken things go to ArMA (data/workorders-config.json). The site can't
  // file a work order for anyone, so make the location easy to paste.
  function renderWorkOrder(room) {
    const card = document.getElementById("workOrderCard");
    const url = B.workOrderUrl(data.registry);
    card.hidden = !url;
    if (!url) return;
    const location = B.workOrderLocation(data.registry, room);
    document.getElementById("workOrderLocation").textContent = location;
    document.getElementById("workOrderLink").href = url;
    const copy = document.getElementById("copyLocation");
    copy.textContent = "Copy";
    copy.onclick = () => {
      const done = () => { copy.textContent = "Copied"; };
      if (navigator.clipboard) navigator.clipboard.writeText(location).then(done, () => selectLocation());
      else selectLocation();
    };
  }

  // Fallback when the clipboard isn't available: select the text so the
  // resident can copy it from the phone's own menu.
  function selectLocation() {
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("workOrderLocation"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // ------------------------------------------------------------------- flow

  function showRoom(rawRoom) {
    const room = (rawRoom || "").trim();
    const floor = RL.floorOf(data.rooms, room);
    if (!floor) {
      roomError.textContent = room ? `Room ${room} isn't on the roster. Check the number and try again.` : "";
      roomError.hidden = !room;
      view.hidden = true;
      return;
    }
    roomError.hidden = true;
    input.value = room;
    window.MyRoom.set(room);
    const url = new URL(window.location.href);
    url.searchParams.set("room", room);
    window.history.replaceState(null, "", url);

    const today = B.today(data.rooms.timezone);
    document.getElementById("roomTitle").textContent = `Room ${room}, ${floor}`;
    renderToday(room, floor, today);
    renderMissed(room, today);
    renderNextDuties(room, today);
    renderBeautification(room, today);
    renderLeave(room, today);
    renderWorkOrder(room);
    view.hidden = false;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    showRoom(input.value);
  });

  B.loadBuilding("../../")
    .then((building) => {
      B.renderBuildingSwitch(building);
      const roster = (name) => B.fetchJson(building.data("roster", name));
      // A new building has no completions or leave reports until its first
      // hourly sync, so those two start empty instead of failing the page.
      return Promise.all([
        roster("rooms.json"),
        roster("schedule.json"),
        roster("tasks.json"),
        roster("completions.json").catch(() => ({ completions: [] })),
        roster("unavailability.json").catch(() => ({ unavailable: [] })),
        B.fetchJson(building.data("beautification", "draws.json")),
        // Optional: without it the page just shows no vacant/renovation notice.
        B.fetchJson(building.site("registry.json")).catch(() => null),
      ]);
    })
    .then(([rooms, schedule, tasks, completions, unavailability, draws, registry]) => {
      data = {
        rooms, schedule, tasks, completions, unavailability, draws, registry,
        completionsIndex: RL.buildCompletionsIndex(completions),
        unavailabilityIndex: RL.buildUnavailabilityIndex(unavailability),
      };
      const options = document.getElementById("roomOptions");
      rooms.floors.forEach((f) => f.rooms.forEach((r) => {
        const opt = el("option");
        opt.value = r;
        options.appendChild(opt);
      }));

      const saved = window.MyRoom.get();
      const fromUrl = new URL(window.location.href).searchParams.get("room");
      if (fromUrl || saved) showRoom(fromUrl || saved);
      // Then pick up reports made since the last sync (see addLiveCompletions).
      return RL.addLiveCompletions(completions, rooms, schedule, B.fetchText).then((fresh) => {
        if (fresh === completions) return;
        data.completions = fresh;
        data.completionsIndex = RL.buildCompletionsIndex(fresh);
        if (!view.hidden) showRoom(input.value);
      });
    })
    .catch((err) => {
      roomError.textContent = `Couldn't load the roster (${err.message}).`;
      roomError.hidden = false;
    });
})();
