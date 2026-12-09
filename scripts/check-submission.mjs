import { execSync } from "node:child_process";

function run(cmd) {
  return execSync(cmd, { encoding: "utf8" }).trim();
}

const branches = run("git branch --list");
const branchLines = branches.split(/\r?\n/).filter(Boolean);
const trackedFiles = run("git ls-files").split(/\r?\n/).filter(Boolean);

console.log("Branches:", branchLines);
if (branchLines.length !== 1) {
  console.error("ERROR: Expected exactly 1 git branch.");
  process.exit(1);
}

const forbidden = trackedFiles.filter(
  (f) =>
    f.startsWith("node_modules/") ||
    f.startsWith(".next/") ||
    f === ".env" ||
    f.startsWith(".env.local")
);
if (forbidden.length > 0) {
  console.error("ERROR: Forbidden files tracked in git:", forbidden);
  process.exit(1);
}

const countObjects = run("git count-objects -vH");
console.log("Git object stats:\n" + countObjects);
console.log(`Tracked files: ${trackedFiles.length}`);
console.log("Submission hygiene check PASSED.");
