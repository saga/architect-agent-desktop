import { app } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";

interface PythonRuntimeManifest {
  pythonVersion: string;
  executable: string;
  sitePackages: string;
}

export class PythonRuntime {
  private resolveRuntime(): { root: string; executable: string; bridge: string; sitePackages: string } {
    const root = app.isPackaged
      ? path.join(process.resourcesPath, "python")
      : path.join(app.getAppPath(), "build", "python-runtime", "current");
    const manifestPath = path.join(root, "runtime.json");
    if (!existsSync(manifestPath)) {
      throw new Error("内置 Python Runtime 尚未构建。请在开发环境运行 npm run build:python。");
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as PythonRuntimeManifest;
    const executable = path.resolve(root, manifest.executable);
    const sitePackages = path.resolve(root, manifest.sitePackages);
    if (!executable.startsWith(root + path.sep) || !sitePackages.startsWith(root + path.sep)) {
      throw new Error("Python Runtime manifest contains an invalid path.");
    }
    const bridge = path.join(root, "onedrive_bridge.py");
    if (!existsSync(executable) || !existsSync(bridge) || !existsSync(sitePackages)) {
      throw new Error("内置 Python Runtime 文件不完整，请重新安装或重新打包应用。");
    }
    return { root, executable, bridge, sitePackages };
  }

  async run<T>(request: Record<string, unknown>, timeoutMs = 60_000): Promise<T> {
    const runtime = this.resolveRuntime();
    return await new Promise<T>((resolve, reject) => {
      const childPath = path.dirname(runtime.executable);
      const env = {
        ...process.env,
        PYTHONPATH: runtime.sitePackages,
        PYTHONNOUSERSITE: "1",
        PYTHONDONTWRITEBYTECODE: "1",
        PYTHONUTF8: "1",
        PATH: childPath + path.delimiter + (process.env.PATH ?? ""),
      };
      const child = spawn(runtime.executable, [runtime.bridge], {
        cwd: app.getPath("userData"),
        env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      });
      let stdout = "";
      let stderr = "";
      let settled = false;
      const finish = (error?: Error, value?: T) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value as T);
      };
      const timer = setTimeout(() => {
        child.kill();
        finish(new Error("OneDrive Python 操作超时。"));
      }, timeoutMs);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        if (stdout.length > 2_000_000) {
          child.kill();
          finish(new Error("OneDrive Python 响应超过允许大小。"));
        }
      });
      child.stderr.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-16_000);
      });
      child.once("error", error => finish(error));
      child.once("close", code => {
        if (settled) return;
        let response: { ok?: boolean; result?: T; error?: string };
        try {
          response = JSON.parse(stdout.trim()) as typeof response;
        } catch {
          finish(new Error("OneDrive Python Runtime 返回了无效响应。" + (stderr ? " " + stderr : "")));
          return;
        }
        if (code !== 0 || response.ok !== true) {
          finish(new Error(response.error || stderr.trim() || "OneDrive 操作失败。"));
          return;
        }
        finish(undefined, response.result);
      });
      child.stdin.on("error", error => finish(error));
      child.stdin.end(JSON.stringify(request), "utf8");
    });
  }
}
