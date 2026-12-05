// Builds report.html from results/results.json + bench/template.html (self-contained, no CDN).
//   node bench/report.js
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const data = fs.readFileSync(path.join(ROOT, "results", "results.json"), "utf8");
const template = fs.readFileSync(path.join(__dirname, "template.html"), "utf8");
const html = template.replace("/*__DATA__*/null", () => data.replace(/</g, "\\u003c"));
fs.writeFileSync(path.join(ROOT, "report.html"), html);
console.log("wrote report.html");
