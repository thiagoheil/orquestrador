#!/usr/bin/env node
/**
 * claude-dashboard
 *
 * Dashboard web local que centraliza o disparo de tarefas para o Claude Code
 * em 3 contas diferentes (cada uma com seu próprio CLAUDE_CONFIG_DIR),
 * escolhendo a conta automaticamente pela pasta/projeto informado, e
 * mostrando status + log de cada conta em tempo real (via Server-Sent
 * Events) no navegador.
 *
 * Requer: node >= 18, express, e as 3 contas já configuradas via
 * CLAUDE_CONFIG_DIR (veja setup-claude-multiconta.sh) e já logadas.
 *
 * Uso:
 *   node index.js
 *   (ou: npm start)
 */

const express = require("express");
const { spawn, exec } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const CONFIG_PATH = path.join(__dirname, "config.json");
const EXAMPLE_PATH = path.join(__dirname, "config.example.json");
const RECENT_PATH = path.join(__dirname, "data", "recent.json");
const MAX_RECENT = 15;
const MAX_LOG_LINES = 500;
const DEFAULT_PORT = 4173;

function expandHome(p) {
  if (!p) return p;
  if (p.startsWith("~")) return path.join(os.homedir(), p.slice(1));
  return p;
}

function readConfigRaw() {
  const file = fs.existsSync(CONFIG_PATH) ? CONFIG_PATH : EXAMPLE_PATH;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function toRuntimeConfig(raw) {
  const cfg = JSON.parse(JSON.stringify(raw));
  for (const key of Object.keys(cfg.accounts)) {
    cfg.accounts[key].configDir = expandHome(cfg.accounts[key].configDir);
  }
  cfg.projects = (cfg.projects || []).map((p) => ({ ...p, path: expandHome(p.path) }));
  cfg.port = cfg.port || DEFAULT_PORT;
  return cfg;
}

function pickAccount(cfg, projectPath) {
  const lower = projectPath.toLowerCase();
  for (const route of cfg.routes) {
    if (lower.includes(route.match.toLowerCase())) return route.account;
  }
  return cfg.default;
}

let configRaw = readConfigRaw();
let config = toRuntimeConfig(configRaw);

function persistProjects(projects) {
  configRaw = { ...configRaw, projects };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(configRaw, null, 2) + "\n");
  config = toRuntimeConfig(configRaw);
}

function loadRecent() {
  try {
    return JSON.parse(fs.readFileSync(RECENT_PATH, "utf8"));
  } catch {
    return [];
  }
}

function saveRecent(list) {
  fs.mkdirSync(path.dirname(RECENT_PATH), { recursive: true });
  fs.writeFileSync(RECENT_PATH, JSON.stringify(list, null, 2) + "\n");
}

function pushRecent(projectPath) {
  if (config.projects.some((p) => p.path === projectPath)) return;
  let recent = loadRecent().filter((p) => p !== projectPath);
  recent.unshift(projectPath);
  saveRecent(recent.slice(0, MAX_RECENT));
}

// ---------------------------------------------------------------------
// Estado + SSE

const accountKeys = Object.keys(config.accounts);
const state = {};
for (const key of accountKeys) {
  state[key] = { status: "idle", lastTask: "-", activity: "-", log: [] };
}

const sseClients = new Set();

function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of sseClients) res.write(payload);
}

function appendLog(accountKey, line, kind = "info") {
  const entry = { line, kind, ts: Date.now() };
  const log = state[accountKey].log;
  log.push(entry);
  if (log.length > MAX_LOG_LINES) log.shift();
  broadcast({ type: "log", account: accountKey, ...entry });
}

function setStatus(accountKey, patch) {
  Object.assign(state[accountKey], patch);
  const s = state[accountKey];
  broadcast({
    type: "status",
    account: accountKey,
    status: s.status,
    lastTask: s.lastTask,
    activity: s.activity,
  });
}

// ---------------------------------------------------------------------
// Parsing dos eventos --output-format stream-json do Claude Code

function truncate(value, n = 300) {
  const s = typeof value === "string" ? value : JSON.stringify(value);
  if (!s) return "";
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function summarizeToolInput(name, input) {
  if (!input) return name;
  if (input.command) return `${name}(${truncate(input.command, 120)})`;
  if (input.file_path) return `${name}(${input.file_path})`;
  if (input.pattern) return `${name}(${truncate(input.pattern, 80)})`;
  return `${name}(${truncate(input, 120)})`;
}

function handleStreamEvent(accountKey, evt) {
  switch (evt.type) {
    case "system":
      appendLog(accountKey, `sessão iniciada (modelo: ${evt.model || "?"})`, "system");
      break;

    case "assistant": {
      const content = evt.message?.content || [];
      for (const block of content) {
        if (block.type === "text" && block.text?.trim()) {
          appendLog(accountKey, block.text.trim(), "assistant");
        } else if (block.type === "tool_use") {
          const summary = summarizeToolInput(block.name, block.input);
          setStatus(accountKey, { activity: summary });
          appendLog(accountKey, `tool: ${summary}`, "tool");
        }
      }
      break;
    }

    case "user": {
      const content = evt.message?.content || [];
      for (const block of content) {
        if (block.type === "tool_result") {
          const text = Array.isArray(block.content)
            ? block.content.map((c) => c.text || "").join(" ")
            : block.content;
          appendLog(accountKey, `resultado: ${truncate(text, 300)}`, block.is_error ? "error" : "tool_result");
        }
      }
      break;
    }

    case "result": {
      setStatus(accountKey, { activity: "-" });
      if (evt.is_error) {
        appendLog(accountKey, `erro: ${truncate(evt.result || evt.error, 300)}`, "error");
      } else {
        const turns = evt.num_turns ? `${evt.num_turns} turnos` : "";
        const cost = evt.total_cost_usd ? `US$${evt.total_cost_usd.toFixed(4)}` : "";
        appendLog(accountKey, `concluído ${[turns, cost].filter(Boolean).join(" · ")}`, "result");
        if (evt.result) appendLog(accountKey, truncate(evt.result, 2000), "result");
      }
      break;
    }

    default:
      appendLog(accountKey, truncate(evt, 300), "raw");
  }
}

// ---------------------------------------------------------------------
// Disparo de tarefas

function runTask(accountKey, projectPath, task) {
  const acc = config.accounts[accountKey];
  setStatus(accountKey, { status: "running", lastTask: task, activity: "iniciando…" });
  appendLog(accountKey, `$ claude -p "${truncate(task, 200)}"  (pasta: ${projectPath})`, "system");

  const child = spawn("claude", ["-p", task, "--output-format", "stream-json", "--verbose"], {
    cwd: projectPath,
    env: { ...process.env, CLAUDE_CONFIG_DIR: acc.configDir },
  });

  let buffer = "";
  child.stdout.on("data", (data) => {
    buffer += data.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        handleStreamEvent(accountKey, JSON.parse(line));
      } catch {
        appendLog(accountKey, line, "raw");
      }
    }
  });

  child.stderr.on("data", (data) => {
    appendLog(accountKey, `[erro] ${data.toString().trim()}`, "error");
  });

  child.on("close", (code) => {
    setStatus(accountKey, { status: "idle", activity: "-" });
    appendLog(accountKey, `[processo encerrado, código ${code}]`, "system");
  });

  child.on("error", (err) => {
    setStatus(accountKey, { status: "idle", activity: "-" });
    appendLog(accountKey, `[falha ao iniciar: ${err.message}]`, "error");
  });
}

// ---------------------------------------------------------------------
// Servidor HTTP

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/state", (req, res) => {
  res.json({
    accounts: Object.fromEntries(
      Object.entries(config.accounts).map(([k, a]) => [k, { label: a.label, configDir: a.configDir }])
    ),
    projects: config.projects,
    recent: loadRecent(),
    state,
  });
});

app.get("/api/events", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.flushHeaders();
  res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`);
  sseClients.add(res);
  req.on("close", () => sseClients.delete(res));
});

app.get("/api/browse", (req, res) => {
  let dir = expandHome(req.query.dir ? String(req.query.dir) : "~");
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    dir = os.homedir();
  }
  try {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ dir, parent: path.dirname(dir), entries });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/run", (req, res) => {
  const task = (req.body.task || "").trim();
  if (!task) return res.status(400).json({ error: "tarefa vazia" });

  let projectPath = expandHome((req.body.path || "").trim());
  if (!projectPath) projectPath = process.cwd();
  if (!fs.existsSync(projectPath)) {
    return res.status(400).json({ error: `pasta não encontrada: ${projectPath}` });
  }

  const accountOverride = req.body.account;
  const accountKey =
    accountOverride && config.accounts[accountOverride] ? accountOverride : pickAccount(config, projectPath);

  pushRecent(projectPath);
  runTask(accountKey, projectPath, task);
  res.json({ ok: true, account: accountKey });
});

app.post("/api/projects", (req, res) => {
  const name = (req.body.name || "").trim();
  const rawPath = (req.body.path || "").trim();
  if (!name || !rawPath) return res.status(400).json({ error: "nome e caminho são obrigatórios" });

  const resolvedPath = expandHome(rawPath);
  if (!fs.existsSync(resolvedPath)) {
    return res.status(400).json({ error: `pasta não encontrada: ${resolvedPath}` });
  }

  const projects = (configRaw.projects || []).filter((p) => p.name !== name);
  projects.push({ name, path: resolvedPath });
  persistProjects(projects);
  res.json({ ok: true, projects: config.projects });
});

app.delete("/api/projects/:name", (req, res) => {
  const projects = (configRaw.projects || []).filter((p) => p.name !== req.params.name);
  persistProjects(projects);
  res.json({ ok: true, projects: config.projects });
});

const server = app.listen(config.port, "127.0.0.1", () => {
  const url = `http://localhost:${config.port}`;
  console.log(`Claude Multi-Conta Dashboard rodando em ${url}`);
  if (process.platform === "darwin") {
    exec(`open ${url}`);
  }
});

server.on("error", (err) => {
  console.error(`Falha ao iniciar o servidor: ${err.message}`);
  process.exit(1);
});
