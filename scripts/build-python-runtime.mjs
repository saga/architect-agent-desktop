import { spawnSync } from "node:child_process";
import { cp, mkdir, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "build", "python-runtime", "current");
const pythonInstall = path.join(output, "python");
const sitePackages = path.join(output, "site-packages");
const platform = process.platform;
const arch = process.arch;

if (!((platform === "darwin" && arch === "arm64") || (platform === "win32" && arch === "x64"))) {
  throw new Error(
    "Python runtime packaging supports macOS Apple Silicon (arm64) and Windows x64 only. " +
    "Build each target on a matching native runner; Intel macOS and Linux are not supported."
  );
}

function run(command, args, extraEnv = {}) {
  const result = spawnSync(command, args, { cwd: root, env: { ...process.env, ...extraEnv }, encoding: "utf8", stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + " exited with status " + result.status);
}

async function findPython(directory) {
  const preferred = new Set(platform === "win32" ? ["python.exe", "python3.13.exe"] : ["python3", "python3.13"]);
  async function walk(current, depth = 0) {
    if (depth > 8) return null;
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const target = path.join(current, entry.name);
      if (preferred.has(entry.name) && (entry.isFile() || entry.isSymbolicLink())) {
        try {
          if ((await stat(target)).isFile()) return await realpath(target);
        } catch { /* try the other executable names */ }
      }
      if (entry.isDirectory()) {
        const found = await walk(target, depth + 1);
        if (found) return found;
      }
    }
    return null;
  }
  return await walk(directory);
}

await rm(output, { recursive: true, force: true });
await mkdir(pythonInstall, { recursive: true });
await mkdir(sitePackages, { recursive: true });

// uv installs Astral's python-build-standalone distributions. uv itself is a
// build-time tool and is never bundled or required on the end-user machine.
run("uv", ["python", "install", "3.13", "--install-dir", pythonInstall]);
const pythonExecutable = await findPython(pythonInstall);
if (!pythonExecutable) throw new Error("uv installed CPython 3.13 but its executable could not be located.");

const lockFile = path.join(output, "requirements.lock");
run("uv", [
  "pip", "compile",
  "--python-version", "3.13",
  "--generate-hashes",
  path.join(root, "python-runtime", "requirements.in"),
  "--output-file", lockFile,
]);
run("uv", [
  "pip", "install",
  "--python", pythonExecutable,
  "--target", sitePackages,
  "--require-hashes",
  "--only-binary", ":all:",
  "--requirement", lockFile,
]);


await cp(path.join(root, "python-runtime", "onedrive_bridge.py"), path.join(output, "onedrive_bridge.py"));
run(pythonExecutable, ["-c", "from onedrive_bridge import MsalTokenCredential; from azure.core.credentials_async import AsyncTokenCredential; assert issubclass(MsalTokenCredential, AsyncTokenCredential); print('python-runtime-ok')"], { PYTHONPATH: sitePackages + path.delimiter + output, PYTHONNOUSERSITE: "1" });
const relativeExecutable = path.relative(output, pythonExecutable).split(path.sep).join("/");
await writeFile(path.join(output, "runtime.json"), JSON.stringify({
  pythonVersion: "3.13",
  distribution: "python-build-standalone",
  platform,
  arch,
  executable: relativeExecutable,
  sitePackages: "site-packages",
  packages: { msal: "1.40.0", "msgraph-sdk": "1.67.0" },
}, null, 2) + "\n", "utf8");

console.log("Embedded Python runtime ready:", relativeExecutable);
