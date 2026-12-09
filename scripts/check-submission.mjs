import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

const branches = git("branch", "--list");
const branchLines = branches.split(/\r?\n/).filter(Boolean);
const trackedFiles = git("ls-files", "-z").split("\0").filter(Boolean);

console.log("Branches:", branchLines);
if (branchLines.length !== 1) {
  console.error("ERROR: Expected exactly 1 git branch.");
  process.exit(1);
}

const forbidden = trackedFiles.filter(
  (f) =>
    f.startsWith("node_modules/") ||
    f.startsWith(".next/") ||
    (/(^|\/)\.env($|\.)/.test(f) && !f.endsWith(".example"))
);
if (forbidden.length > 0) {
  console.error("ERROR: Forbidden files tracked in git:", forbidden);
  process.exit(1);
}

const byteLimit = 10_000_000;
const sourceBytes = trackedFiles.reduce((total, file) => total + statSync(file).size, 0);
const objectStats = git("count-objects", "-v");
const sizes = Object.fromEntries(objectStats.split(/\r?\n/).map((line) => line.split(": ")));
const historyBytes = (Number(sizes.size) + Number(sizes["size-pack"])) * 1024;
if (sourceBytes >= byteLimit || historyBytes >= byteLimit) {
  console.error("ERROR: Tracked source or Git objects reach the 10 MB submission limit.");
  process.exit(1);
}
const remoteBranches = git("for-each-ref", "--format=%(refname)", "refs/remotes/origin")
  .split(/\r?\n/).filter((branch) => branch && !branch.endsWith("/HEAD"));
if (remoteBranches.length > 1) {
  console.error("ERROR: Multiple cached origin branches. Verify remote branches before submission.");
  process.exit(1);
}
const countObjects = git("count-objects", "-vH");
console.log("Git object stats:\n" + countObjects);
console.log(`Tracked source bytes: ${sourceBytes}; Git object bytes: ${historyBytes}`);
console.log("Cached origin branches:", remoteBranches);
console.log("Repository visibility and current remote branches require a live GitHub check.");
console.log(`Tracked files: ${trackedFiles.length}`);
console.log("Submission hygiene check PASSED.");
