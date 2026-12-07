/* ============================================================
   Bottom tab bar, shared by every page.
   Include with <script src=".../assets/js/tabbar.js" defer></script>.
   Links are resolved from this script's own URL, so it works from
   the site root and from modules/<id>/ alike. To add a tab, add an
   entry to TABS (keep it to 5 so each tab stays thumb-sized).
   ============================================================ */

(function () {
  "use strict";

  const ICONS = {
    today: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    roster: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    grounds: '<path d="M12 21V11M12 11c0-4 3-7 7-7 0 4-3 7-7 7zM12 14c0-3-2.5-5.5-6-5.5 0 3 2.5 5.5 6 5.5z"/>',
    sop: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5"/>',
    events: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  };

  const TABS = [
    { id: "today", label: "Today", path: "index.html" },
    { id: "roster", label: "Roster", path: "modules/roster/index.html" },
    { id: "grounds", label: "Grounds", path: "modules/beautification/index.html" },
    { id: "sop", label: "SOP", path: "modules/sop/index.html" },
    { id: "events", label: "Events", path: "modules/calendar/index.html" },
  ];

  const script = document.currentScript;
  const root = new URL("../../", script ? script.src : window.location.href);

  function normalize(pathname) {
    return pathname.replace(/index\.html$/, "");
  }

  const here = normalize(window.location.pathname);

  const items = TABS.map((tab) => {
    const url = new URL(tab.path, root);
    const current = normalize(url.pathname) === here;
    return `<li><a href="${url.href}"${current ? ' aria-current="page"' : ""}>` +
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[tab.id]}</svg>` +
      `${tab.label}</a></li>`;
  }).join("");

  const nav = document.createElement("nav");
  nav.className = "tab-bar";
  nav.setAttribute("aria-label", "Main");
  nav.style.setProperty("--tab-count", String(TABS.length));
  nav.innerHTML = `<ul>${items}</ul>`;
  document.body.appendChild(nav);
})();
