/* ============================================================
   My Room — one resident's view: today's status, missed duties
   they can still make up, their next cleaning days (with that
   day's checklist), beautification picks, and leave/TDY.
   Relies on window.RosterLogic and window.BeautificationLogic.

   The room number is remembered in localStorage on this device
   only. ?room=212 in the URL opens straight to that room (handy
   for a QR code on a door).
   ============================================================ */

(function () {
  "use strict";

  const STORAGE_KEY = window.MyRoom ? window.MyRoom.KEY : "barracks.myRoom";
  const NEXT_DUTY_COUNT = 3;
  const UPCOMING_DRAWS = 6;
  const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const RL = window.RosterLogic;
  const form = document.getElementById("roomForm");
  const input = document.getElementById("roomInput");
  const roomError = document.getElementById("roomError");
  const view = document.getElementById("roomView");

  let data = null; // everything fetched, once

  // ---------------------------------------------------------------- helpers

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function formatDay(dateStr) {
    const d = RL.parseDateStr(dateStr);
    return `${DOW[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }

  function formatTime(isoTimestamp) {
    const d = new Date(isoTimestamp);
    if (isNaN(d.getTime())) return isoTimestamp;
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function link(href, label, className) {
    const a = el("a", className || "mark-done-btn", label);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    return a;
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

  function floorOf(room) {
    const floor = data.rooms.floors.find((f) => f.rooms.indexOf(room) !== -1);
    return floor ? floor.name : null;
  }

  // Every scheduled duty day for this room, in date order.
  function dutyDays(room) {
    return Object.keys(data.schedule.days || {})
      .filter((dateStr) => Object.values(data.schedule.days[dateStr]).indexOf(room) !== -1)
      .sort();
  }

  // --------------------------------------------------------------- sections

  function renderToday(room, floor, today) {
    const list = document.getElementById("todayList");
    list.innerHTML = "";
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
        list.appendChild(row("today-status-row is-done", "Today:", `✓ duty done at ${formatTime(done.timestamp)}.`));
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
    const upcoming = dutyDays(room).filter((d) => d > today).slice(0, NEXT_DUTY_COUNT);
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
      const tasks = (data.tasks.tasks || {})[DOW[RL.parseDateStr(dateStr).getUTCDay()]] || [];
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
    const BL = window.BeautificationLogic;
    const upcoming = BL.getSchedule(data.draws, today, UPCOMING_DRAWS);
    const mine = upcoming.find((d) => d.rooms.indexOf(room) !== -1);
    const last = BL.getPast(data.draws, today, 1000).find((d) => d.rooms.indexOf(room) !== -1);
    const time = data.draws.startTime ? ` at ${BL.formatTime(data.draws.startTime)}` : "";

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

  // ------------------------------------------------------------------- flow

  function showRoom(rawRoom) {
    const room = (rawRoom || "").trim();
    const floor = floorOf(room);
    if (!floor) {
      roomError.textContent = room ? `Room ${room} isn't on the roster. Check the number and try again.` : "";
      roomError.hidden = !room;
      view.hidden = true;
      return;
    }
    roomError.hidden = true;
    input.value = room;
    try {
      localStorage.setItem(STORAGE_KEY, room);
    } catch (e) {
      // Private browsing etc. -- the page still works, it just won't remember.
    }
    const url = new URL(window.location.href);
    url.searchParams.set("room", room);
    window.history.replaceState(null, "", url);

    const today = RL.todayStr(data.rooms.timezone);
    document.getElementById("roomTitle").textContent = `Room ${room}, ${floor}`;
    renderToday(room, floor, today);
    renderMissed(room, today);
    renderNextDuties(room, today);
    renderBeautification(room, today);
    renderLeave(room, today);
    view.hidden = false;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    showRoom(input.value);
  });

  const json = (path) => fetch(path, { cache: "no-store" }).then((r) => r.json());

  Promise.all([
    json("../roster/rooms.json"),
    json("../roster/schedule.json"),
    json("../roster/tasks.json"),
    json("../roster/completions.json"),
    json("../roster/unavailability.json"),
    json("../beautification/draws.json"),
  ])
    .then(([rooms, schedule, tasks, completions, unavailability, draws]) => {
      data = {
        rooms, schedule, tasks, completions, unavailability, draws,
        completionsIndex: RL.buildCompletionsIndex(completions),
        unavailabilityIndex: RL.buildUnavailabilityIndex(unavailability),
      };
      const options = document.getElementById("roomOptions");
      rooms.floors.forEach((f) => f.rooms.forEach((r) => {
        const opt = document.createElement("option");
        opt.value = r;
        options.appendChild(opt);
      }));

      let saved = "";
      try {
        saved = localStorage.getItem(STORAGE_KEY) || "";
      } catch (e) {
        saved = "";
      }
      const fromUrl = new URL(window.location.href).searchParams.get("room");
      if (fromUrl || saved) showRoom(fromUrl || saved);
    })
    .catch((err) => {
      roomError.textContent = `Couldn't load the roster (${err.message}).`;
      roomError.hidden = false;
    });
})();
