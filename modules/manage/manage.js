/* ============================================================
   Building manager page (modules/manage/?b=<building>).
   Not in the tab bar: building managers bookmark it. Shows
   whether their workbook was brought in (site-data/<b>/status.json,
   written by scripts/fetch_workbooks.py), which rooms are vacant or
   under renovation, and the links to hand to residents.
   Relies on window.Barracks (core.js).
   ============================================================ */

(function () {
  "use strict";

  const B = window.Barracks;
  const el = B.el;

  function optional(path, fallback) {
    return B.fetchJson(path).catch(() => fallback);
  }

  function para(text, className) {
    return el("p", className || null, text);
  }

  function renderStatus(status) {
    const body = document.getElementById("statusBody");
    body.innerHTML = "";
    if (!status) {
      body.appendChild(para("No status yet. It appears after the next hourly sync.", "hint"));
      return;
    }
    if (status.source !== "workbook") {
      body.appendChild(para("This building is edited in the site's repository, not a workbook yet. Ask the site owner to link your workbook (see the guide below)."));
      return;
    }
    if (status.problem) {
      const box = el("div", "manage-problem");
      box.appendChild(el("strong", null, "Your last changes weren't brought in."));
      box.appendChild(para(status.problem));
      box.appendChild(para("Fix that in your workbook. Until then the site keeps showing your last good data.", "hint"));
      body.appendChild(box);
    } else {
      body.appendChild(el("p", "manage-ok", "✓ Your workbook was read without problems."));
    }
    if (status.lastChangedOn) {
      body.appendChild(para(`Last change brought in: ${B.formatDate(status.lastChangedOn, "weekday")}.`, "hint"));
    }
    (status.warnings || []).forEach((w) => body.appendChild(para(`Note: ${w}`, "hint")));
    body.appendChild(para("The site checks your workbook every hour, so changes show up within about an hour.", "hint"));
  }

  function renderRoomStatus(registry, today) {
    const list = document.getElementById("roomStatusList");
    list.innerHTML = "";
    const periods = ((registry && registry.roomStatus) || [])
      .filter((p) => !p.until || p.until >= today)
      .sort((a, b) => (a.from + a.room).localeCompare(b.from + b.room));
    if (!periods.length) {
      list.appendChild(el("li", null, "None. Every room is in the rotation."));
      return;
    }
    periods.forEach((p) => {
      const li = el("li");
      li.appendChild(el("strong", null, `Room ${p.room}`));
      let text = ` ${B.roomStatusLabel(p)}`;
      if (p.from > today) text += ` (starts ${B.formatDate(p.from, "short")})`;
      if (p.note) text += ` · ${p.note}`;
      li.appendChild(document.createTextNode(text));
      list.appendChild(li);
    });
  }

  function addLink(list, href, label, note) {
    if (!href) return;
    const li = el("li");
    li.appendChild(B.externalLink(href, label));
    if (note) li.appendChild(document.createTextNode(` ${note}`));
    list.appendChild(li);
  }

  function renderLinks(building, completions, unavailability) {
    const list = document.getElementById("residentLinks");
    list.innerHTML = "";
    const site = new URL(`../../?b=${encodeURIComponent(building.id)}`, window.location.href).href;
    addLink(list, site, "Site for your building", `(${site})`);
    addLink(list, completions.formUrl, "Duty done Form");
    addLink(list, unavailability.formUrl, "Leave/TDY Form");
  }

  // A building just added to buildings.csv isn't in site-data/buildings.json
  // until its workbook has been brought in, but its status.json is: show
  // that, so its manager can see why.
  function renderNotLiveYet(id) {
    document.getElementById("buildingName").textContent = `Building ${id}`;
    document.querySelectorAll(".manage-card").forEach((card, i) => { card.hidden = i > 0 && i < 3; });
    return optional(`../../site-data/${encodeURIComponent(id)}/status.json`, null).then((status) => {
      if (!status) {
        renderStatus(null);
        return;
      }
      renderStatus(status);
      if (!status.problem) {
        document.getElementById("statusBody").appendChild(
          para("Your building isn't on the site yet. It appears after the next hourly sync.", "hint"));
      }
    });
  }

  const requested = new URL(window.location.href).searchParams.get("b") || "";

  B.loadBuilding("../../")
    .then((building) => {
      if (/^[A-Za-z0-9-]+$/.test(requested) && requested !== building.id) return renderNotLiveYet(requested);
      document.getElementById("buildingName").textContent = building.name;
      document.title = `${building.name} manager — Barracks Manager Automation`;
      B.renderBuildingSwitch(building);
      return Promise.all([
        optional(building.site("status.json"), null),
        optional(building.site("registry.json"), null),
        optional(building.data("roster", "completions.json"), {}),
        optional(building.data("roster", "unavailability.json"), {}),
      ]).then(([status, registry, completions, unavailability]) => {
        const today = B.today(registry && registry.timezone);
        renderStatus(status);
        renderRoomStatus(registry, today);
        renderLinks(building, completions, unavailability);
      });
    })
    .catch((err) => {
      document.getElementById("statusBody").innerHTML = "";
      document.getElementById("statusBody").appendChild(para(`Couldn't load this page: ${err.message}`));
    });
})();
