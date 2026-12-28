#!/usr/bin/env node
// make.mjs <folder> --from <owner> [--ref <branch>] — AN INSTANCE, FROM NOTHING: every repo of the owner that holds instance.json, at the head of its default branch (no
// pins), then the data each declares, then each one's own install steps as what they need is made, then one start that must come up whole. Which commits were used is
// written in lock.json, so the same question gets the same answer until the instance is updated. `--ref`: take that branch from a repo that has it (to try work).
import fs from "node:fs"; import path from "node:path"; import { spawnSync, execFileSync } from "node:child_process";
import { fetchParts, ownerOf, install, fetchData } from "./build.mjs";
const argv = process.argv.slice(2), opt = (f) => { const i = argv.indexOf(f); return i < 0 ? null : argv.splice(i, 2)[1]; }, from = opt("--from"), ref = opt("--ref"), dir = argv[0];
if (!dir || !from) { console.error("make.mjs <folder> --from <owner> [--ref <branch>]"); process.exit(2); }
for (const t of ["git", "gh", "bzcat", "tar", "bash"]) if (spawnSync(t, ["--help"], { stdio: "ignore" }).error) { console.error(`needed first: ${t}`); process.exit(1); }
const [a, b] = process.versions.node.split(".").map(Number); if (a < 22 || (a === 22 && b < 15)) { console.error(`needed first: node 22.15 or newer, this is ${process.versions.node}`); process.exit(1); }
if (spawnSync("gh", ["auth", "status"], { stdio: "ignore" }).status !== 0) { console.error("needed first: gh auth login (some of the data and parts are private)"); process.exit(1); }
const root = path.resolve(dir); fs.mkdirSync(root, { recursive: true });
const free = Number(execFileSync("df", ["-Pk", root], { encoding: "utf8" }).trim().split("\n").at(-1).split(/\s+/)[3]) / 1048576; /* regex-ok: the columns of df */ if (free < 16) { console.error(`needed first: 16 GB free, this disk has ${Math.floor(free)}`); process.exit(1); }
const cf = path.join(root, "instance.config.json"); if (!fs.existsSync(cf)) fs.writeFileSync(cf, JSON.stringify({ from: ownerOf(from), earlierTalk: false }, null, 1) + "\n");
try { fetchParts(root, ownerOf(from), { ref }); await fetchData(root); await install(root); } catch (e) { console.error(`NOT INSTALLED: ${e.message}`); process.exit(1); }
