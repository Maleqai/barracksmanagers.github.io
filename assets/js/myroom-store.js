/* ============================================================
   The resident's own room number, remembered on this device only
   (localStorage, no account). Shared by the home page, the roster,
   the beautification page and modules/myroom, which all use the
   same key so picking your room once works everywhere.
   ============================================================ */

(function () {
  "use strict";

  const KEY = "barracks.myRoom";

  function get() {
    try {
      return localStorage.getItem(KEY) || "";
    } catch (e) {
      return "";
    }
  }

  function set(room) {
    try {
      if (room) localStorage.setItem(KEY, room);
      else localStorage.removeItem(KEY);
    } catch (e) {
      // Private browsing etc. -- the page still works, it just won't remember.
    }
  }

  window.MyRoom = { KEY, get, set };
})();
