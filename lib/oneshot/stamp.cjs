// node stamp.cjs "<step>" — appends a UTC timestamp line to timings.md beside this file.
const fs = require("fs"), path = require("path");
const f = path.join(__dirname, "timings.md");
if (!fs.existsSync(f)) fs.writeFileSync(f, "| time (UTC) | step |\n|---|---|\n");
fs.appendFileSync(f, `| ${new Date().toISOString()} | ${process.argv.slice(2).join(" ") || "-"} |\n`);
console.log("stamped", process.argv.slice(2).join(" "));
