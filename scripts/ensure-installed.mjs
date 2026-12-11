#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PLUGIN_ID = process.env.PASEO_PLUGIN_ID || "paseo-annotation";
const PLUGIN_DIR = process.env.PASEO_PLUGIN_DIR || resolve(__dirname, "..");
const PASEO_HOME = process.env.PASEO_HOME || join(homedir(), ".paseo");
const CONFIG_PATH = join(PASEO_HOME, "config.json");
const STATE_DIR = join(homedir(), ".local", "state", "paseo-annotation");
const STATE_PATH = join(STATE_DIR, "ensure-status.json");
const LOCK_PATH = "/tmp/paseo-annotation-ensure.lock";

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry-run");
const JSON_OUTPUT = args.has("--json");

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquireLock() {
  if (DRY_RUN) return true;
  try {
    writeFileSync(LOCK_PATH, String(process.pid), { flag: "wx", mode: 0o600 });
    return true;
  } catch (err) {
    if (err?.code !== "EEXIST") throw err;
    try {
      const existingPid = Number.parseInt(readFileSync(LOCK_PATH, "utf8").trim(), 10);
      if (isPidAlive(existingPid)) {
        return false;
      }
      unlinkSync(LOCK_PATH);
      writeFileSync(LOCK_PATH, String(process.pid), { flag: "wx", mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }
}

function releaseLock() {
  if (DRY_RUN) return;
  try {
    unlinkSync(LOCK_PATH);
  } catch {
    // Ignore if already removed.
  }
}

function runPaseo(paseoArgs, timeoutMs = 45_000) {
  try {
    const stdout = execFileSync("paseo", paseoArgs, {
      encoding: "utf8",
      timeout: timeoutMs,
      env: { ...process.env, PASEO_HOME },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, stdout: stdout.trim(), stderr: "" };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout ?? "").trim(),
      stderr: String(err?.stderr ?? err?.message ?? "").trim(),
    };
  }
}

function parsePluginList(raw) {
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed?.plugins)) return parsed.plugins;
  return [];
}

function findPluginEntry(list, id) {
  return (
    list.find((item) => item && (item.id === id || item.pluginId === id)) || null
  );
}

function atomicWriteJson(filePath, value) {
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmpPath, 0o600);
  renameSync(tmpPath, filePath);
}

function writeStatus(report) {
  if (DRY_RUN) return;
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_PATH, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
}

function emit(report, exitCode = 0) {
  if (JSON_OUTPUT) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const actionSummary = report.actions.length > 0 ? report.actions.join(", ") : "noop";
    process.stdout.write(
      `[paseo-annotation-ensure] status=${report.status} pluginStatus=${report.pluginStatus ?? "none"} actions=${actionSummary}\n`,
    );
  }
  process.exit(exitCode);
}

function main() {
  if (!acquireLock()) {
    emit(
      {
        checkedAt: new Date().toISOString(),
        dryRun: DRY_RUN,
        pluginId: PLUGIN_ID,
        pluginDir: PLUGIN_DIR,
        status: "locked",
        changed: false,
        actions: ["skip_concurrent_run"],
      },
      0,
    );
  }

  try {
    const report = {
      checkedAt: new Date().toISOString(),
      dryRun: DRY_RUN,
      pluginId: PLUGIN_ID,
      pluginDir: PLUGIN_DIR,
      configPath: CONFIG_PATH,
      daemonReachable: false,
      pluginsEnabled: false,
      pluginInstalled: false,
      pluginEnabled: false,
      pluginStatus: null,
      pluginError: null,
      changed: false,
      actions: [],
      status: "ok",
    };

    if (!existsSync(join(PLUGIN_DIR, "paseo-plugin.json"))) {
      report.status = "error";
      report.pluginError = `Missing paseo-plugin.json in ${PLUGIN_DIR}`;
      writeStatus(report);
      emit(report, 1);
    }

    if (!existsSync(CONFIG_PATH)) {
      report.status = "waiting_for_config";
      report.actions.push("wait_for_paseo_config");
      writeStatus(report);
      emit(report, 0);
    }

    let config;
    try {
      config = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    } catch (err) {
      report.status = "error";
      report.pluginError = `Failed to parse ${CONFIG_PATH}: ${err?.message ?? err}`;
      writeStatus(report);
      emit(report, 1);
    }

    report.pluginsEnabled = config.pluginsEnabled === true;

    // 1. Ensure pluginsEnabled is true and applied to the daemon.
    if (!report.pluginsEnabled) {
      report.actions.push("enable_plugins_global");
      report.changed = true;
      if (!DRY_RUN) {
        config.pluginsEnabled = true;
        atomicWriteJson(CONFIG_PATH, config);
        const reloadRes = runPaseo(["reload", "--json"], 20_000);
        if (!reloadRes.ok) {
          report.status = "error";
          report.pluginError = `paseo reload failed: ${reloadRes.stderr || reloadRes.stdout}`;
          writeStatus(report);
          emit(report, 1);
        }
        report.pluginsEnabled = true;
      }
    }

    // 2. Inspect current plugin catalog from live daemon.
    const lsBefore = runPaseo(["plugin", "ls", "--json"], 20_000);
    if (!lsBefore.ok) {
      report.daemonReachable = false;
      report.status = "daemon_unreachable";
      report.pluginError = lsBefore.stderr || lsBefore.stdout;
      writeStatus(report);
      emit(report, DRY_RUN ? 1 : 0);
    }
    report.daemonReachable = true;

    let entry = findPluginEntry(parsePluginList(lsBefore.stdout), PLUGIN_ID);
    if (entry) {
      report.pluginInstalled = true;
      report.pluginEnabled = entry.enabled !== false;
      report.pluginStatus = entry.status ?? null;
      report.pluginError = entry.error ?? null;
    }

    // 3. Reconcile missing / disabled / non-running plugin.
    const needsInstall = !entry;
    const needsEnable = Boolean(entry && entry.enabled === false);
    const needsReload = Boolean(entry && entry.enabled !== false && entry.status !== "running");

    if (needsInstall) {
      report.actions.push(`install:${PLUGIN_DIR}`);
      report.changed = true;
      if (!DRY_RUN) {
        const res = runPaseo(["plugin", "install", PLUGIN_DIR], 90_000);
        if (!res.ok) {
          report.status = "error";
          report.pluginError = `paseo plugin install failed: ${res.stderr || res.stdout}`;
          writeStatus(report);
          emit(report, 1);
        }
      }
    } else if (needsEnable) {
      report.actions.push(`enable:${PLUGIN_ID}`);
      report.changed = true;
      if (!DRY_RUN) {
        const res = runPaseo(["plugin", "enable", PLUGIN_ID], 60_000);
        if (!res.ok) {
          report.status = "error";
          report.pluginError = `paseo plugin enable failed: ${res.stderr || res.stdout}`;
          writeStatus(report);
          emit(report, 1);
        }
      }
    } else if (needsReload) {
      report.actions.push(`reload:${PLUGIN_ID}`);
      report.changed = true;
      if (!DRY_RUN) {
        const res = runPaseo(["plugin", "reload", PLUGIN_ID], 90_000);
        if (!res.ok) {
          report.status = "error";
          report.pluginError = `paseo plugin reload failed: ${res.stderr || res.stdout}`;
          writeStatus(report);
          emit(report, 1);
        }
      }
    }

    // 4. Re-verify final runtime state after any mutation.
    if (!DRY_RUN && report.changed) {
      const lsAfter = runPaseo(["plugin", "ls", "--json"], 20_000);
      if (!lsAfter.ok) {
        report.status = "error";
        report.pluginError = `Post-reconcile plugin ls failed: ${lsAfter.stderr || lsAfter.stdout}`;
        writeStatus(report);
        emit(report, 1);
      }
      entry = findPluginEntry(parsePluginList(lsAfter.stdout), PLUGIN_ID);
      report.pluginInstalled = Boolean(entry);
      report.pluginEnabled = Boolean(entry && entry.enabled !== false);
      report.pluginStatus = entry?.status ?? null;
      report.pluginError = entry?.error ?? null;
      if (!entry || entry.status !== "running") {
        report.status = "error";
        report.pluginError =
          report.pluginError || `Plugin ${PLUGIN_ID} did not reach running state (got ${report.pluginStatus})`;
        writeStatus(report);
        emit(report, 1);
      }
    }

    report.status = DRY_RUN && report.changed ? "would_reconcile" : "ok";
    writeStatus(report);
    emit(report, 0);
  } finally {
    releaseLock();
  }
}

main();
