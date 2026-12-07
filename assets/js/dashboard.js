/* ============================================================
   Home ("Today") page.

   Top to bottom:
   1. Your duty: the saved room's next cleaning day, that day's
      tasks and a Mark done button (or a room picker if no room is
      saved on this device yet -- see assets/js/myroom-store.js).
   2. Who's on duty today (or the next weekday, on weekends).
   3. Next area beautification, and whether your room is in it.
   4. Next event, then every tool from modules.json.

   Relies on window.RosterLogic, window.BeautificationLogic and
   window.MyRoom.
   ============================================================ */

(function () {
  "use strict";

  const RL = window.RosterLogic;
  const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTH = ["January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"];

  // The barracks' timezone, from modules/roster/rooms.json. Until that
  // loads (or if it's unset), RosterLogic.todayStr falls back to the
  // viewer's local date -- never the UTC date, which rolls over at
  // 7-8 PM Eastern.
  let barracksTimeZone = "";
  let roster = null; // { rooms, schedule, tasks, completions, unavailability, indexes }

  function todayStr() {
    return RL.todayStr(barracksTimeZone);
  }

  function escapeHtml(s) {
    const div = document.createElement("div");
    div.textContent = s == null ? "" : String(s);
    return div.innerHTML.replace(/"/g, "&quot;");
  }

  // "2026-12-08" -> "Tuesday, Dec 8"
  function formatDay(dateStr) {
    const d = RL.parseDateStr(dateStr);
    return `${DOW[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }

  // "2026-12-08" -> "Tue, Dec 8"
  function formatShortDate(dateStr) {
    const d = RL.parseDateStr(dateStr);
    return `${DOW[d.getUTCDay()].slice(0, 3)}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }

  function daysBetween(fromStr, toStr) {
    return Math.round((RL.parseDateStr(toStr) - RL.parseDateStr(fromStr)) / 86400000);
  }

  function relativeDay(today, dateStr) {
    const n = daysBetween(today, dateStr);
    if (n === 0) return "Today";
    if (n === 1) return "Tomorrow";
    return `In ${n} days`;
  }

  function formatTime(isoTimestamp) {
    // See modules/roster/roster.js for why no timezone conversion happens here.
    const d = new Date(isoTimestamp);
    if (isNaN(d.getTime())) return isoTimestamp;
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function floorOf(room) {
    const floor = roster.rooms.floors.find((f) => f.rooms.indexOf(room) !== -1);
    return floor ? floor.name : null;
  }

  function addDays(dateStr, n) {
    const d = RL.parseDateStr(dateStr);
    d.setUTCDate(d.getUTCDate() + n);
    return RL.toDateStr(d);
  }

  // ------------------------------------------------------------ your duty

  function nextDutyDate(room, today) {
    return Object.keys(roster.schedule.days || {})
      .filter((dateStr) => dateStr >= today)
      .sort()
      .find((dateStr) => Object.values(roster.schedule.days[dateStr]).indexOf(room) !== -1);
  }

  function tasksFor(dateStr) {
    const dow = DOW[RL.parseDateStr(dateStr).getUTCDay()];
    return ((roster.tasks && roster.tasks.tasks) || {})[dow] || [];
  }

  function renderPicker(hero, message) {
    const options = roster.rooms.floors
      .map((f) => f.rooms.map((r) => `<option value="${escapeHtml(r)}"></option>`).join(""))
      .join("");
    hero.innerHTML = `
      <div class="duty-hero-body">
        <h2 class="duty-hero-title">Which room is yours?</h2>
        <p class="duty-hero-text">Save it on this phone to see your next cleaning day and what to clean.</p>
        <form class="room-picker" id="heroRoomForm">
          <label for="heroRoomInput" class="visually-hidden">Your room number</label>
          <input id="heroRoomInput" type="text" inputmode="numeric" autocomplete="off"
                 list="heroRoomOptions" placeholder="Room number" required />
          <datalist id="heroRoomOptions">${options}</datalist>
          <button type="submit" class="btn btn-primary">Save</button>
        </form>
        ${message ? `<p class="duty-hero-error" role="alert">${escapeHtml(message)}</p>` : ""}
      </div>`;
    hero.querySelector("form").addEventListener("submit", (e) => {
      e.preventDefault();
      const room = hero.querySelector("input").value.trim();
      if (!floorOf(room)) {
        renderPicker(hero, `Room ${room} isn't on the roster. Check the number and try again.`);
        hero.querySelector("input").focus();
        return;
      }
      window.MyRoom.set(room);
      renderHero();
      renderOnDuty();
      renderNextBeautification();
    });
  }

  function renderHero() {
    const hero = document.getElementById("dutyHero");
    const room = window.MyRoom.get();
    const today = todayStr();

    if (!room || !floorOf(room)) {
      renderPicker(hero);
      return;
    }

    const floor = floorOf(room);
    const dutyDate = nextDutyDate(room, today);
    const footer = `
      <div class="duty-hero-footer">
        <span>Room <span class="placard">${escapeHtml(room)}</span>, ${escapeHtml(floor)}</span>
        <span class="duty-hero-links">
          <a href="modules/myroom/index.html?room=${encodeURIComponent(room)}">All my duties</a>
          <button type="button" class="link-btn" id="changeRoom">Change room</button>
        </span>
      </div>`;

    let body;
    if (!dutyDate) {
      body = `
        <p class="duty-hero-kicker">Your next cleaning duty</p>
        <h2 class="duty-hero-title">Not posted yet</h2>
        <p class="duty-hero-text">The schedule is posted through the end of next month. Check back then.</p>`;
    } else {
      const isToday = dutyDate === today;
      const away = RL.getUnavailability(roster.unavailabilityIndex, room, dutyDate);
      const done = RL.getCompletion(roster.completionsIndex, room, dutyDate);
      const tasks = tasksFor(dutyDate);
      const taskList = tasks.length
        ? `<ul class="duty-tasks">${tasks.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>`
        : "";

      let action = "";
      if (away) {
        action = `<p class="duty-hero-status is-away">You reported leave or TDY through ${escapeHtml(formatDay(away.endDate))}.</p>`;
      } else if (done) {
        action = `<p class="duty-hero-status is-done">Done at ${escapeHtml(formatTime(done.timestamp))}. Thanks.</p>`;
      } else if (isToday) {
        const href = RL.buildReportUrl(roster.completions, floor, dutyDate);
        if (href) {
          action = `<a class="btn btn-primary btn-block" href="${escapeHtml(href)}" target="_blank" rel="noopener">Mark duty done</a>`;
        }
      }
      const leaveUrl = roster.unavailability.formUrl;
      const leave = !away && !done && leaveUrl
        ? `<a class="duty-hero-leave" href="${escapeHtml(leaveUrl)}" target="_blank" rel="noopener">Away that day? Report leave or TDY</a>`
        : "";

      body = `
        <p class="duty-hero-kicker">${isToday ? "You're on cleaning duty" : "Your next cleaning duty"}</p>
        <h2 class="duty-hero-title placard">${isToday ? "Today" : escapeHtml(formatDay(dutyDate))}</h2>
        <p class="duty-hero-text">${isToday ? escapeHtml(formatDay(dutyDate)) : escapeHtml(relativeDay(today, dutyDate))}. Here's what to clean:</p>
        ${taskList}
        ${action}
        ${leave}`;
    }

    // Missed duties for this room that can still be made up.
    const missed = RL.getMissedDuties(
      roster.rooms, roster.schedule, roster.completions,
      roster.completionsIndex, roster.unavailabilityIndex, today
    ).filter((m) => m.room === room);
    const missedHtml = missed
      .map((m) => {
        const href = RL.buildReportUrl(roster.completions, m.floor, m.date);
        return `<li>Missed ${escapeHtml(formatShortDate(m.date))}${href
          ? ` <a class="mark-done-btn" href="${escapeHtml(href)}" target="_blank" rel="noopener">Report made up</a>`
          : ""}</li>`;
      })
      .join("");

    hero.innerHTML = `
      <div class="duty-hero-body">
        ${body}
        ${missedHtml ? `<ul class="duty-missed">${missedHtml}</ul>` : ""}
      </div>
      ${footer}`;

    document.getElementById("changeRoom").addEventListener("click", () => {
      window.MyRoom.set("");
      renderPicker(hero);
      renderOnDuty();
      renderNextBeautification();
      hero.querySelector("input").focus();
    });
  }

  // -------------------------------------------------------- who's on duty

  function renderOnDuty() {
    const list = document.getElementById("todayDuty");
    const title = document.getElementById("onDutyTitle");
    const today = todayStr();
    const mine = window.MyRoom.get();

    // On weekends (or before the rotation starts), show the next weekday
    // that has a posted assignment instead of a dead end.
    let day = today;
    let assigned = [];
    for (let i = 0; i < 7; i++) {
      const candidate = addDays(today, i);
      assigned = RL.getAssignmentsForDate(candidate, roster.rooms, roster.schedule).filter((a) => a.room);
      if (assigned.length) {
        day = candidate;
        break;
      }
    }

    if (!assigned.length) {
      title.textContent = "On duty today";
      list.innerHTML = `<li class="empty-state">No cleaning duty this week.</li>`;
      return;
    }

    const isToday = day === today;
    title.textContent = isToday ? "On duty today" : `On duty ${formatDay(day)}`;
    list.innerHTML = assigned
      .map((a) => {
        const you = a.room === mine ? " is-you" : "";
        const label = `<span class="duty-room"><span class="placard room-chip${you}">${escapeHtml(a.room)}</span>` +
          `<span class="duty-floor">${escapeHtml(a.floor)}${you ? ", you" : ""}</span></span>`;
        const away = RL.getUnavailability(roster.unavailabilityIndex, a.room, day);
        if (away) {
          return `<li>${label}<span class="mini-unavailable">Away through ${escapeHtml(formatShortDate(away.endDate))}</span></li>`;
        }
        if (!isToday) return `<li>${label}</li>`;
        const completion = RL.getCompletion(roster.completionsIndex, a.room, day);
        if (completion) {
          return `<li>${label}<span class="mini-done">&#10003; Done ${escapeHtml(formatTime(completion.timestamp))}</span></li>`;
        }
        const href = RL.buildReportUrl(roster.completions, a.floor, day);
        const button = href
          ? `<a class="mark-done-btn" href="${escapeHtml(href)}" target="_blank" rel="noopener">Mark done</a>`
          : `<span class="mini-pending">Not done yet</span>`;
        return `<li>${label}${button}</li>`;
      })
      .join("");
  }

  function loadRoster() {
    const json = (path) => fetch(path, { cache: "no-store" }).then((r) => r.json());
    return Promise.all([
      json("modules/roster/rooms.json"),
      json("modules/roster/schedule.json"),
      json("modules/roster/tasks.json"),
      json("modules/roster/completions.json"),
      json("modules/roster/unavailability.json"),
    ]).then(([rooms, schedule, tasks, completions, unavailability]) => {
      barracksTimeZone = rooms.timezone || "";
      roster = {
        rooms, schedule, tasks, completions, unavailability,
        completionsIndex: RL.buildCompletionsIndex(completions),
        unavailabilityIndex: RL.buildUnavailabilityIndex(unavailability),
      };
    });
  }

  // ------------------------------------------------- beautification, events

  let drawsData = null;

  function renderNextBeautification() {
    const valueEl = document.getElementById("beautDate");
    const subEl = document.getElementById("beautSub");
    const roomsEl = document.getElementById("beautRooms");
    const load = drawsData
      ? Promise.resolve(drawsData)
      : fetch("modules/beautification/draws.json", { cache: "no-store" }).then((r) => r.json());
    load
      .then((draws) => {
        drawsData = draws;
        const next = window.BeautificationLogic.getSchedule(draws, todayStr(), 1)[0];
        if (!next) throw new Error("no upcoming draws");
        const mine = window.MyRoom.get();
        const time = draws.startTime ? ` at ${window.BeautificationLogic.formatTime(draws.startTime)}` : "";
        valueEl.textContent = `${formatDay(next.date)}${time}`;
        roomsEl.innerHTML = next.rooms
          .slice()
          .sort()
          .map((r) => `<span class="beaut-mini-pill${r === mine ? " is-you" : ""}">${escapeHtml(r)}</span>`)
          .join("");
        if (mine && floorOf(mine)) {
          subEl.textContent = next.rooms.indexOf(mine) !== -1
            ? `Room ${mine} is picked. Report at the start time.`
            : `Room ${mine} isn't picked this time.`;
        } else {
          subEl.textContent = "";
        }
      })
      .catch(() => {
        valueEl.textContent = "Couldn't load the schedule.";
      });
  }

  function renderNextEvent() {
    fetch("modules/calendar/events.json", { cache: "no-store" })
      .then((r) => r.json())
      .then((events) => {
        const today = todayStr();
        const upcoming = events
          .filter((e) => e.date >= today)
          .sort((a, b) => (a.date < b.date ? -1 : 1));
        const titleEl = document.getElementById("nextEventTitle");
        const subEl = document.getElementById("nextEventSub");
        if (upcoming.length > 0) {
          titleEl.textContent = upcoming[0].title;
          subEl.textContent = formatDay(upcoming[0].date);
        } else {
          titleEl.textContent = "Nothing scheduled";
          subEl.textContent = "";
        }
      })
      .catch(() => {
        document.getElementById("nextEventTitle").textContent = "Couldn't load events.";
      });
  }

  function renderModuleGrid(modules) {
    const grid = document.getElementById("moduleGrid");
    grid.innerHTML = modules
      .map(
        (m) => `
        <a class="card module-card" href="${escapeHtml(m.path)}">
          <h3>${escapeHtml(m.name)}</h3>
          <p>${escapeHtml(m.description || "")}</p>
        </a>`
      )
      .join("");
  }

  function renderDateLine() {
    const d = RL.parseDateStr(todayStr());
    document.getElementById("todayDate").textContent =
      `${DOW[d.getUTCDay()]}, ${MONTH[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }

  fetch("modules.json")
    .then((r) => r.json())
    .then(renderModuleGrid)
    .catch(() => {
      document.getElementById("moduleGrid").innerHTML = "";
    });

  // Every widget needs the barracks' timezone to know what "today" is,
  // so load the roster data first.
  loadRoster()
    .then(() => {
      renderDateLine();
      renderHero();
      renderOnDuty();
    })
    .catch(() => {
      document.getElementById("dutyHero").innerHTML =
        `<div class="duty-hero-body"><p class="duty-hero-text">Couldn't load the roster. Check your connection and reload.</p></div>`;
      document.getElementById("todayDuty").innerHTML = `<li class="empty-state">Couldn't load the roster.</li>`;
    })
    .then(() => {
      renderNextEvent();
      renderNextBeautification();
    });
})();
