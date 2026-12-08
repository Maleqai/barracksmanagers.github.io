/* ============================================================
   Home ("Today") page.

   Top to bottom:
   1. Your duty: the saved room's next cleaning day, that day's
      tasks and a Mark done button (or a room picker if no room is
      saved on this device yet -- see assets/js/myroom-store.js).
   2. Who's on duty today (or the next weekday, on weekends).
   3. Next area beautification, and whether your room is in it.
   4. Next event, then every tool from modules.json.

   Relies on window.Barracks (core.js), window.RosterLogic,
   window.BeautificationLogic and window.MyRoom.
   ============================================================ */

(function () {
  "use strict";

  const B = window.Barracks;
  const RL = window.RosterLogic;
  const escapeHtml = B.escapeHtml;

  // The barracks' timezone, from modules/roster/rooms.json. Until that
  // loads (or if it's unset), Barracks.today falls back to the
  // viewer's local date -- never the UTC date, which rolls over at
  // 7-8 PM Eastern.
  let barracksTimeZone = "";
  let roster = null; // { rooms, schedule, tasks, completions, unavailability, indexes }

  function todayStr() {
    return B.today(barracksTimeZone);
  }

  function relativeDay(today, dateStr) {
    const n = B.daysBetween(today, dateStr);
    if (n === 0) return "Today";
    if (n === 1) return "Tomorrow";
    return `In ${n} days`;
  }

  function floorOf(room) {
    return RL.floorOf(roster.rooms, room);
  }

  // ------------------------------------------------------------ your duty

  function nextDutyDate(room, today) {
    return RL.dutyDays(roster.schedule, room).find((dateStr) => dateStr >= today);
  }

  function tasksFor(dateStr) {
    return ((roster.tasks && roster.tasks.tasks) || {})[B.dayName(dateStr)] || [];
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
    const armaUrl = B.workOrderUrl(roster.registry);
    const reportLink = armaUrl
      ? `<a href="${escapeHtml(armaUrl)}" target="_blank" rel="noopener">Report a problem</a>`
      : "";
    const footer = `
      <div class="duty-hero-footer">
        <span>Room <span class="placard">${escapeHtml(room)}</span>, ${escapeHtml(floor)}</span>
        <span class="duty-hero-links">
          <a href="modules/myroom/index.html?room=${encodeURIComponent(room)}">All my duties</a>
          ${reportLink}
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
        action = `<p class="duty-hero-status is-away">You reported leave or TDY through ${escapeHtml(B.formatDate(away.endDate, "weekday"))}.</p>`;
      } else if (done) {
        action = `<p class="duty-hero-status is-done">Done at ${escapeHtml(B.formatTimestamp(done.timestamp))}. Thanks.</p>`;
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
        <h2 class="duty-hero-title placard">${isToday ? "Today" : escapeHtml(B.formatDate(dutyDate, "weekday"))}</h2>
        <p class="duty-hero-text">${isToday ? escapeHtml(B.formatDate(dutyDate, "weekday")) : escapeHtml(relativeDay(today, dutyDate))}. Here's what to clean:</p>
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
        return `<li>Missed ${escapeHtml(B.formatDate(m.date, "weekdayShort"))}${href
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
      const candidate = B.addDays(today, i);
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
    title.textContent = isToday ? "On duty today" : `On duty ${B.formatDate(day, "weekday")}`;
    list.innerHTML = assigned
      .map((a) => {
        const you = a.room === mine ? " is-you" : "";
        const label = `<span class="duty-room"><span class="placard room-chip${you}">${escapeHtml(a.room)}</span>` +
          `<span class="duty-floor">${escapeHtml(a.floor)}${you ? ", you" : ""}</span></span>`;
        const away = RL.getUnavailability(roster.unavailabilityIndex, a.room, day);
        if (away) {
          return `<li>${label}<span class="mini-unavailable">Away through ${escapeHtml(B.formatDate(away.endDate, "weekdayShort"))}</span></li>`;
        }
        if (!isToday) return `<li>${label}</li>`;
        const completion = RL.getCompletion(roster.completionsIndex, a.room, day);
        if (completion) {
          return `<li>${label}<span class="mini-done">&#10003; Done ${escapeHtml(B.formatTimestamp(completion.timestamp))}</span></li>`;
        }
        const href = RL.buildReportUrl(roster.completions, a.floor, day);
        const button = href
          ? `<a class="mark-done-btn" href="${escapeHtml(href)}" target="_blank" rel="noopener">Mark done</a>`
          : `<span class="mini-pending">Not done yet</span>`;
        return `<li>${label}${button}</li>`;
      })
      .join("");
  }

  // The building this page shows (B.loadBuilding), set before anything loads.
  let building = null;

  function loadRoster() {
    return B.loadBuilding("").then((b) => {
      building = b;
      B.renderBuildingSwitch(building);
      const file = (name) => B.fetchJson(building.data("roster", name));
      // A new building has no completions or leave reports until its first
      // hourly sync, so those two start empty instead of failing the page.
      return Promise.all([
        file("rooms.json"),
        file("schedule.json"),
        file("tasks.json"),
        file("completions.json").catch(() => ({ completions: [] })),
        file("unavailability.json").catch(() => ({ unavailable: [] })),
        // Optional: only used for vacant/renovation and the ArMA link.
        B.fetchJson(building.site("registry.json")).catch(() => null),
      ]);
    }).then(([rooms, schedule, tasks, completions, unavailability, registry]) => {
      barracksTimeZone = rooms.timezone || "";
      roster = {
        rooms, schedule, tasks, completions, unavailability, registry,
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
      : B.fetchJson(building.data("beautification", "draws.json"));
    load
      .then((draws) => {
        drawsData = draws;
        const next = window.BeautificationLogic.getSchedule(draws, todayStr(), 1)[0];
        if (!next) throw new Error("no upcoming draws");
        const mine = window.MyRoom.get();
        const time = draws.startTime ? ` at ${B.formatClock(draws.startTime)}` : "";
        valueEl.textContent = `${B.formatDate(next.date, "weekday")}${time}`;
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
    B.fetchJson(building.data("calendar", "events.json"))
      .then((events) => {
        const today = todayStr();
        const upcoming = events
          .filter((e) => e.date >= today)
          .sort((a, b) => (a.date < b.date ? -1 : 1));
        const titleEl = document.getElementById("nextEventTitle");
        const subEl = document.getElementById("nextEventSub");
        if (upcoming.length > 0) {
          titleEl.textContent = upcoming[0].title;
          subEl.textContent = B.formatDate(upcoming[0].date, "weekday");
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
    document.getElementById("todayDate").textContent = B.formatDate(todayStr(), "weekdayLong");
  }

  B.fetchJson("modules.json")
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
      // Then pick up reports made since the last sync (see addLiveCompletions).
      const published = roster.completions;
      return RL.addLiveCompletions(published, roster.rooms, roster.schedule, B.fetchText).then((fresh) => {
        if (fresh === published) return;
        roster.completions = fresh;
        roster.completionsIndex = RL.buildCompletionsIndex(fresh);
        renderHero();
        renderOnDuty();
      });
    })
    .catch(() => {
      document.getElementById("dutyHero").innerHTML =
        `<div class="duty-hero-body"><p class="duty-hero-text">Couldn't load the roster. Check your connection and reload.</p></div>`;
      document.getElementById("todayDuty").innerHTML = `<li class="empty-state">Couldn't load the roster.</li>`;
    })
    .then(() => {
      if (!building) {
        // site-data/buildings.json didn't load, so nothing else can.
        document.getElementById("beautDate").textContent = "Couldn't load.";
        document.getElementById("nextEventTitle").textContent = "Couldn't load events.";
        return;
      }
      renderNextEvent();
      renderNextBeautification();
    });
})();
