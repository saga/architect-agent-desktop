import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

// electron-builder copies every installed optional dependency into the app.
// When packaging Windows x64 from macOS/Linux, temporarily swap the host's
// platform packages for the win32-x64 ones so the Windows build contains only
// Windows binaries (and the host node_modules is restored afterwards).
const projectRoot = process.cwd();
const nodeModules = path.join(projectRoot, "node_modules");
const cacheDir = path.join(projectRoot, ".cache", "win32-native");
const backupDir = path.join(projectRoot, ".cache", "host-native-backup");
const manifestPath = path.join(backupDir, "manifest.json");

const nonWinPattern = /-(darwin|linux|freebsd|openbsd|android)/;
const platformRoots = [
  path.join(nodeModules, "@microsoft"),
  path.join(nodeModules, "@duckdb"),
  path.join(nodeModules, "@napi-rs"),
  path.join(nodeModules, "@koromix"),
  path.join(nodeModules, "@microsoft", "copilot-sdk", "node_modules", "@koromix"),
];
const parentPackages = [
  "@microsoft/copilot-sdk",
  "@microsoft/copilot-sdk/node_modules/koffi",
  "koffi",
  "@duckdb/node-bindings",
  "@napi-rs/canvas",
];

function isDirectory(target) {
  return existsSync(target) && statSync(target).isDirectory();
}

function restoreHostPackages() {
  if (!existsSync(manifestPath)) return;
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  for (const relativePath of manifest) {
    const source = path.join(backupDir, relativePath);
    const destination = path.join(nodeModules, relativePath);
    if (existsSync(source) && !existsSync(destination)) {
      mkdirSync(path.dirname(destination), { recursive: true });
      renameSync(source, destination);
    }
  }
  rmSync(backupDir, { recursive: true, force: true });
}

function collectHostPackages() {
  const result = [];
  for (const root of platformRoots) {
    if (!isDirectory(root)) continue;
    for (const name of readdirSync(root)) {
      if (!nonWinPattern.test(name)) continue;
      const fullPath = path.join(root, name);
      if (isDirectory(fullPath)) result.push(path.relative(nodeModules, fullPath));
    }
  }
  return result;
}

function collectWinPackages() {
  const result = new Map();
  for (const parent of parentPackages) {
    const packageJsonPath = path.join(nodeModules, ...parent.split("/"), "package.json");
    if (!existsSync(packageJsonPath)) continue;
    const { optionalDependencies = {} } = JSON.parse(readFileSync(packageJsonPath, "utf8"));
    for (const [name, version] of Object.entries(optionalDependencies)) {
      if (/win32-x64/.test(name)) result.set(name, version);
    }
  }
  return result;
}

function ensureWinPackage(name, version) {
  const cachePath = path.join(cacheDir, ...name.split("/"));
  const destination = path.join(nodeModules, ...name.split("/"));

  if (existsSync(destination) && !existsSync(cachePath)) {
    mkdirSync(path.dirname(cachePath), { recursive: true });
    renameSync(destination, cachePath);
  }
  if (!existsSync(cachePath)) {
    const tarballDir = path.join(cacheDir, ".tarballs");
    mkdirSync(tarballDir, { recursive: true });
    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    const output = execFileSync(
      npm,
      ["pack", `${name}@${version}`, "--pack-destination", tarballDir, "--json"],
      {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
        shell: process.platform === "win32",
      },
    );
    const tarball = path.join(tarballDir, JSON.parse(output)[0].filename);
    mkdirSync(cachePath, { recursive: true });
    execFileSync("tar", ["-xzf", tarball, "-C", cachePath, "--strip-components=1"], { stdio: "inherit" });
    rmSync(tarball, { force: true });
  }

  mkdirSync(path.dirname(destination), { recursive: true });
  rmSync(destination, { recursive: true, force: true });
  cpSync(cachePath, destination, { recursive: true });
}

function stashWinPackages(winPackages) {
  for (const name of winPackages.keys()) {
    const destination = path.join(nodeModules, ...name.split("/"));
    const cachePath = path.join(cacheDir, ...name.split("/"));
    if (!existsSync(destination)) continue;
    mkdirSync(path.dirname(cachePath), { recursive: true });
    rmSync(cachePath, { recursive: true, force: true });
    renameSync(destination, cachePath);
    try {
      rmdirSync(path.dirname(destination));
    } catch {
      // parent still contains other packages
    }
  }
}

restoreHostPackages();

const shouldSwap = process.platform !== "win32";
const hostPackages = shouldSwap ? collectHostPackages() : [];
const winPackages = shouldSwap ? collectWinPackages() : new Map();
let swapped = false;

function runBuilder() {
  const args = process.argv.slice(2);
  const builderArgs = args.length > 0 ? args : ["--win", "portable", "--x64", "--publish", "never"];
  const bin = path.join(nodeModules, ".bin", process.platform === "win32" ? "electron-builder.cmd" : "electron-builder");
  const result = spawnSync(bin, builderArgs, {
    cwd: projectRoot,
    stdio: "inherit",
    env: process.env,
    shell: process.platform === "win32",
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

if (!shouldSwap) {
  runBuilder();
} else {
  try {
    if (hostPackages.length > 0) {
      rmSync(backupDir, { recursive: true, force: true });
      for (const relativePath of hostPackages) {
        const source = path.join(nodeModules, relativePath);
        const destination = path.join(backupDir, relativePath);
        mkdirSync(path.dirname(destination), { recursive: true });
        renameSync(source, destination);
      }
      writeFileSync(manifestPath, JSON.stringify(hostPackages));
    }
    for (const [name, version] of winPackages) ensureWinPackage(name, version);
    swapped = true;
    runBuilder();
  } finally {
    if (swapped) stashWinPackages(winPackages);
    restoreHostPackages();
  }
}
