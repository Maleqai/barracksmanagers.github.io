// Loads the site's browser scripts into Node for testing. They are classic
// scripts that each set one global (window.Barracks, window.RosterLogic...),
// and fall back to globalThis when there is no window, so running them in
// this context makes those globals available to the tests.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..", "..");

function load(...files) {
  files.forEach((file) => {
    vm.runInThisContext(fs.readFileSync(path.join(ROOT, file), "utf8"), { filename: file });
  });
  return globalThis;
}

module.exports = { load, ROOT };
