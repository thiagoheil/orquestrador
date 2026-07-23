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
const { spawn, exec, execFile, execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const CONFIG_PATH = path.join(__dirname, "config.json");
const EXAMPLE_PATH = path.join(__dirname, "config.example.json");
const RECENT_PATH = path.join(__dirname, "data", "recent.json");
const THREADS_PATH = path.join(__dirname, "data", "threads.json");
const MAX_RECENT = 15;
const MAX_LOG_LINES = 500;
const DEFAULT_PORT = 4173;
const DEFAULT_PERMISSION_MODE = "acceptEdits";
const PERMISSION_MODES = ["plan", "acceptEdits", "bypassPermissions", "auto", "manual", "dontAsk"];

function expandHome(p) {
  if (!p) return p;
  if (p.startsWith("~")) return path.join(os.homedir(), p.slice(1));
  return p;
}

// Descobre o caminho do binário `claude`. Um app iniciado fora do shell
// interativo (ex.: npm start via VSCode) nem sempre herda o PATH onde o
// `claude` está instalado, então resolvemos aqui, na ordem:
//   1. config.json "claudeBin" (override explícito)
//   2. env CLAUDE_BIN
//   3. `which claude` no PATH atual
//   4. locais comuns de instalação
// Se nada for achado, cai em "claude" mesmo (e o erro ENOENT continua claro).
function resolveClaudeBin(configuredBin) {
  const candidates = [];
  if (configuredBin) candidates.push(expandHome(configuredBin));
  if (process.env.CLAUDE_BIN) candidates.push(expandHome(process.env.CLAUDE_BIN));

  try {
    const found = execFileSync("which", ["claude"], { encoding: "utf8" }).trim();
    if (found) candidates.push(found);
  } catch {
    // não achou no PATH — segue para os locais conhecidos
  }

  candidates.push(
    path.join(os.homedir(), ".local/bin/claude"),
    path.join(os.homedir(), ".claude/local/claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude"
  );

  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c)) {
        fs.accessSync(c, fs.constants.X_OK);
        return c;
      }
    } catch {
      // não executável — tenta o próximo
    }
  }
  return "claude";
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
  cfg.allowedDirs = (cfg.allowedDirs || []).map(expandHome);
  cfg.port = cfg.port || DEFAULT_PORT;
  cfg.permissionMode = PERMISSION_MODES.includes(cfg.permissionMode)
    ? cfg.permissionMode
    : DEFAULT_PERMISSION_MODE;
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
const CLAUDE_BIN = resolveClaudeBin(configRaw.claudeBin);

// Grava qualquer chave no config.json e recarrega a config em memória.
function persistConfig(patch) {
  configRaw = { ...configRaw, ...patch };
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
// Threads de conversa (uma por pasta de projeto)
//
// Cada pasta mantém sua própria conversa contínua: guardamos o session_id
// devolvido pelo Claude Code e passamos --resume nas mensagens seguintes.
// Sem isso, cada mensagem viraria uma sessão nova, sem memória da anterior.

function loadThreads() {
  try {
    return JSON.parse(fs.readFileSync(THREADS_PATH, "utf8"));
  } catch {
    return {};
  }
}

function saveThreads(threads) {
  fs.mkdirSync(path.dirname(THREADS_PATH), { recursive: true });
  fs.writeFileSync(THREADS_PATH, JSON.stringify(threads, null, 2) + "\n");
}

function getThread(projectPath) {
  return loadThreads()[projectPath] || null;
}

function updateThread(projectPath, patch) {
  const threads = loadThreads();
  threads[projectPath] = { ...(threads[projectPath] || {}), ...patch, ultimoUso: Date.now() };
  saveThreads(threads);
  return threads[projectPath];
}

function clearThread(projectPath) {
  const threads = loadThreads();
  delete threads[projectPath];
  saveThreads(threads);
}

// ---------------------------------------------------------------------
// Estado + SSE

const accountKeys = Object.keys(config.accounts);
const state = {};
const runningChildren = {}; // key -> ChildProcess em execução
for (const key of accountKeys) {
  state[key] = { status: "idle", lastTask: "-", activity: "-", log: [] };
}

const sseClients = new Set();

function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

// Ping periódico pra manter a conexão viva e limpar clientes mortos (aba
// fechada, rede caiu) sem esperar um broadcast real acontecer.
setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(": ping\n\n");
    } catch {
      sseClients.delete(res);
    }
  }
}, 20000).unref();

// `extra` carrega os campos estruturados que o frontend usa pra estilizar a
// mensagem (nome da ferramenta, texto completo do resultado, custo…). `line`
// continua sendo o texto puro, usado como fallback e na cópia da conversa.
function appendLog(accountKey, line, kind = "info", extra = null) {
  const entry = { line, kind, ts: Date.now(), ...(extra || {}) };
  const log = state[accountKey].log;
  log.push(entry);
  if (log.length > MAX_LOG_LINES) log.shift();
  broadcast({ type: "log", account: accountKey, ...entry });
}

function broadcastThread(projectPath, thread) {
  broadcast({ type: "thread", path: projectPath, thread });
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
    projectPath: s.projectPath || activeFolderFor(accountKey),
  });
}

// A "conversa ativa" de uma conta é a pasta em que ela rodou por último. Em
// memória isso está em state[account].projectPath; se o servidor reiniciou,
// derivamos da thread mais recente daquela conta (data/threads.json persiste).
function activeFolderFor(accountKey) {
  if (state[accountKey]?.projectPath) return state[accountKey].projectPath;
  const threads = loadThreads();
  let best = null;
  for (const [pasta, t] of Object.entries(threads)) {
    if (t.accountKey !== accountKey || !t.sessionId) continue;
    if (!best || (t.ultimoUso || 0) > (best.ultimoUso || 0)) best = { pasta, ultimoUso: t.ultimoUso };
  }
  return best ? best.pasta : null;
}

// ---------------------------------------------------------------------
// Parsing dos eventos --output-format stream-json do Claude Code

function truncate(value, n = 300) {
  const s = typeof value === "string" ? value : JSON.stringify(value);
  if (!s) return "";
  return s.length > n ? s.slice(0, n) + "…" : s;
}

// Só o argumento, sem o nome da ferramenta: o frontend renderiza os dois em
// estilos diferentes (nome em destaque, argumento em texto secundário).
function toolArg(input) {
  if (!input) return "";
  if (input.command) return truncate(input.command, 160);
  if (input.file_path) return input.file_path;
  if (input.pattern) return truncate(input.pattern, 100);
  if (input.description) return truncate(input.description, 120);
  return truncate(input, 120);
}

function summarizeToolInput(name, input) {
  const arg = toolArg(input);
  return arg ? `${name}(${arg})` : name;
}

function handleStreamEvent(accountKey, evt, projectPath) {
  switch (evt.type) {
    case "system":
      // Só o "init" é início de sessão. Antes, qualquer evento system virava
      // "sessão iniciada (modelo: ?)", poluindo o log com dezenas de linhas.
      if (evt.subtype === "init") {
        appendLog(
          accountKey,
          `sessão iniciada (modelo: ${evt.model || "?"}, permissão: ${evt.permissionMode || "?"})`,
          "system"
        );
        if (evt.session_id && projectPath) {
          const t = updateThread(projectPath, { sessionId: evt.session_id, accountKey });
          broadcastThread(projectPath, t);
        }
      } else if (evt.subtype) {
        appendLog(accountKey, `[${evt.subtype}]`, "system");
      }
      break;

    case "assistant": {
      const content = evt.message?.content || [];
      for (const block of content) {
        if (block.type === "text" && block.text?.trim()) {
          appendLog(accountKey, block.text.trim(), "assistant");
        } else if (block.type === "tool_use") {
          const summary = summarizeToolInput(block.name, block.input);
          setStatus(accountKey, { activity: summary });
          appendLog(accountKey, summary, "tool", { tool: block.name, arg: toolArg(block.input) });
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
          // `preview` é a linha fechada; `full` é o que aparece ao expandir.
          appendLog(accountKey, `resultado: ${truncate(text, 300)}`, block.is_error ? "error" : "tool_result", {
            preview: truncate(text, 200),
            full: truncate(text, 4000),
          });
        }
      }
      break;
    }

    case "result": {
      setStatus(accountKey, { activity: "-" });
      if (evt.is_error) {
        appendLog(accountKey, `erro: ${truncate(evt.result || evt.error, 300)}`, "error");
      } else {
        if (evt.result) appendLog(accountKey, evt.result, "result");
        const turns = evt.num_turns ? `${evt.num_turns} turnos` : "";
        const cost = evt.total_cost_usd ? `US$${evt.total_cost_usd.toFixed(4)}` : "";
        const secs = evt.duration_ms ? `${(evt.duration_ms / 1000).toFixed(1)}s` : "";
        appendLog(accountKey, `concluído ${[turns, cost, secs].filter(Boolean).join(" · ")}`, "done", {
          turns,
          cost,
          secs,
        });
      }
      // Contabiliza a mensagem e o custo na thread daquela pasta.
      if (projectPath) {
        const prev = getThread(projectPath) || {};
        const t = updateThread(projectPath, {
          mensagens: (prev.mensagens || 0) + 1,
          custoTotal: (prev.custoTotal || 0) + (evt.total_cost_usd || 0),
        });
        broadcastThread(projectPath, t);
      }
      break;
    }

    case "rate_limit_event": {
      // Só interessa quando NÃO está liberado (perto do limite / bloqueado).
      const info = evt.rate_limit_info || {};
      if (info.status && info.status !== "allowed") {
        const resets = info.resetsAt ? ` (reseta ${new Date(info.resetsAt * 1000).toLocaleTimeString("pt-BR")})` : "";
        appendLog(accountKey, `limite de uso: ${info.status}${resets}`, "error");
      }
      break;
    }

    default:
      appendLog(accountKey, truncate(evt, 300), "raw");
  }
}

// ---------------------------------------------------------------------
// Disparo de tarefas

function runTask(accountKey, projectPath, task, options = {}) {
  const acc = config.accounts[accountKey];
  const permissionMode = PERMISSION_MODES.includes(options.permissionMode)
    ? options.permissionMode
    : config.permissionMode;

  const args = ["-p", task, "--output-format", "stream-json", "--verbose"];

  // Continuidade: retoma a conversa daquela pasta. A sessão pertence ao
  // CLAUDE_CONFIG_DIR da conta que a criou, então só dá pra retomar se a
  // conta for a mesma — caso contrário começa uma sessão nova.
  const thread = options.newConversation ? null : getThread(projectPath);
  const resuming = Boolean(thread && thread.sessionId && thread.accountKey === accountKey);
  if (resuming) args.push("--resume", thread.sessionId);

  args.push("--permission-mode", permissionMode);

  const extraDirs = (config.allowedDirs || []).filter((d) => d && d !== projectPath);
  if (extraDirs.length) args.push("--add-dir", ...extraDirs);

  setStatus(accountKey, {
    status: "running",
    lastTask: task,
    activity: "iniciando…",
    projectPath,
  });
  // A tarefa vira uma mensagem do usuário no chat (antes ficava escondida
  // dentro da linha `$ claude -p "…"`, junto com metadados de execução).
  appendLog(accountKey, task, "user", {
    pasta: projectPath,
    permissao: permissionMode,
    conversa: resuming ? "continuando" : "nova",
  });

  // configDir vazio = conta pessoal padrão: NÃO sobrescreve CLAUDE_CONFIG_DIR,
  // deixando o claude usar o login padrão em ~/.claude.json. Se sobrescrever
  // com ~/.claude, ele passa a procurar o login em ~/.claude/.claude.json
  // (arquivo diferente e vazio) e reclama de "not logged in".
  const env = { ...process.env };
  if (acc.configDir) {
    env.CLAUDE_CONFIG_DIR = acc.configDir;
  } else {
    delete env.CLAUDE_CONFIG_DIR;
  }

  // stdin em "ignore" (/dev/null): sem isso, o `claude -p` fica esperando
  // EOF do stdin e trava para sempre.
  const child = spawn(CLAUDE_BIN, args, {
    cwd: projectPath,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  runningChildren[accountKey] = child;

  let buffer = "";
  child.stdout.on("data", (data) => {
    buffer += data.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        handleStreamEvent(accountKey, JSON.parse(line), projectPath);
      } catch {
        appendLog(accountKey, line, "raw");
      }
    }
  });

  child.stderr.on("data", (data) => {
    appendLog(accountKey, `[erro] ${data.toString().trim()}`, "error");
  });

  // "exit" dispara assim que o processo termina, mesmo que algum subprocesso
  // ainda segure os pipes de stdout/stderr (o "close" pode nunca vir nesse
  // caso). É o que garante que o status volte pra idle após um cancelamento.
  child.on("exit", (code, signal) => {
    if (runningChildren[accountKey] !== child) return;
    delete runningChildren[accountKey];
    setStatus(accountKey, { status: "idle", activity: "-" });
    appendLog(accountKey, `[processo encerrado, ${signal ? `sinal ${signal}` : `código ${code}`}]`, "system");
  });

  child.on("error", (err) => {
    if (runningChildren[accountKey] === child) delete runningChildren[accountKey];
    setStatus(accountKey, { status: "idle", activity: "-" });
    appendLog(accountKey, `[falha ao iniciar: ${err.message}]`, "error");
  });
}

// ---------------------------------------------------------------------
// Servidor HTTP

const app = express();

// Proteção contra DNS rebinding e CSRF.
//
// Este servidor executa um agente com permissão de mexer em arquivos, então
// quem consegue falar com ele consegue rodar comandos na máquina. Escutar só
// em 127.0.0.1 não basta: um site malicioso pode apontar o próprio domínio
// para 127.0.0.1 (DNS rebinding) e, do ponto de vista do navegador, virar
// "mesma origem" — sem CORS pra atrapalhar. A defesa é recusar qualquer
// requisição cujo Host não seja localhost, e qualquer Origin de fora.
const HOSTS_PERMITIDOS = new Set([
  `localhost:${config.port}`,
  `127.0.0.1:${config.port}`,
  `[::1]:${config.port}`,
]);

app.use((req, res, next) => {
  if (!HOSTS_PERMITIDOS.has(req.headers.host || "")) {
    return res.status(403).type("text/plain").send("Host não permitido.");
  }
  const origin = req.headers.origin;
  if (origin) {
    let hostname;
    try {
      hostname = new URL(origin).hostname;
    } catch {
      return res.status(403).type("text/plain").send("Origin inválida.");
    }
    if (!["localhost", "127.0.0.1", "::1"].includes(hostname)) {
      return res.status(403).type("text/plain").send("Origin não permitida.");
    }
  }
  next();
});

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/state", (req, res) => {
  res.json({
    accounts: Object.fromEntries(
      Object.entries(config.accounts).map(([k, a]) => [
        k,
        { label: a.label, configDir: a.configDir || "padrão (~/.claude.json)" },
      ])
    ),
    projects: config.projects,
    recent: loadRecent(),
    allowedDirs: config.allowedDirs,
    permissionMode: config.permissionMode,
    permissionModes: PERMISSION_MODES,
    threads: loadThreads(),
    claudeBin: CLAUDE_BIN,
    // A conversa ativa de cada conta (pasta), pra caixa de resposta do painel
    // funcionar mesmo depois de reiniciar o servidor.
    activeFolders: Object.fromEntries(accountKeys.map((k) => [k, activeFolderFor(k)])),
    state,
  });
});

app.get("/api/events", (req, res) => {
  req.socket.setTimeout(0);
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`);
  sseClients.add(res);

  const cleanup = () => sseClients.delete(res);
  req.on("close", cleanup);
  res.on("error", cleanup);
});

// Abre o seletor NATIVO de pastas do macOS (Finder) via AppleScript e
// devolve o caminho escolhido. Como o servidor roda na mesma máquina do
// usuário, o diálogo aparece na tela dele normalmente.
app.get("/api/pick-folder", (req, res) => {
  if (process.platform !== "darwin") {
    return res.status(400).json({ error: "seletor nativo disponível apenas no macOS" });
  }
  const start = expandHome(req.query.start ? String(req.query.start) : "");
  let script = 'POSIX path of (choose folder with prompt "Selecione a pasta do projeto"';
  if (start && fs.existsSync(start)) {
    script += ` default location (POSIX file ${JSON.stringify(start)})`;
  }
  script += ")";

  execFile("osascript", ["-e", script], (err, stdout) => {
    if (err) {
      // Cancelou o diálogo (-128) ou outro erro: não é falha da aplicação.
      return res.json({ cancelled: true });
    }
    res.json({ path: stdout.trim().replace(/\/$/, "") });
  });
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

  if (runningChildren[accountKey]) {
    return res.status(409).json({
      error: `conta "${config.accounts[accountKey].label}" já está executando uma tarefa`,
    });
  }

  pushRecent(projectPath);
  runTask(accountKey, projectPath, task, {
    permissionMode: req.body.permissionMode,
    newConversation: Boolean(req.body.newConversation),
  });
  res.json({ ok: true, account: accountKey, path: projectPath });
});

// Resposta pelo painel: continua a conversa ATIVA de uma conta específica,
// forçando a conta e a pasta daquela conversa. Assim o --resume nunca erra por
// causa do seletor global — é isto que conserta o "perde o contexto ao voltar
// pra responder outra conta".
app.post("/api/reply", (req, res) => {
  const accountKey = req.body.account;
  if (!accountKey || !config.accounts[accountKey]) {
    return res.status(400).json({ error: "conta inválida" });
  }
  const task = (req.body.task || "").trim();
  if (!task) return res.status(400).json({ error: "tarefa vazia" });

  const projectPath = activeFolderFor(accountKey);
  if (!projectPath) {
    return res.status(400).json({
      error: `a conta "${config.accounts[accountKey].label}" ainda não tem conversa; inicie uma na barra acima`,
    });
  }
  if (!fs.existsSync(projectPath)) {
    return res.status(400).json({ error: `pasta da conversa não encontrada: ${projectPath}` });
  }
  if (runningChildren[accountKey]) {
    return res.status(409).json({
      error: `conta "${config.accounts[accountKey].label}" já está executando uma tarefa`,
    });
  }

  runTask(accountKey, projectPath, task, { permissionMode: req.body.permissionMode });
  res.json({ ok: true, account: accountKey, path: projectPath });
});

app.post("/api/stop", (req, res) => {
  const accountKey = req.body.account;
  const child = runningChildren[accountKey];
  if (!child) return res.status(400).json({ error: "nenhuma tarefa em execução nessa conta" });
  child.kill("SIGTERM");
  appendLog(accountKey, "[tarefa cancelada pelo usuário]", "error");
  // Se não morrer em 2s (processo travado), força SIGKILL.
  setTimeout(() => {
    if (runningChildren[accountKey] === child) child.kill("SIGKILL");
  }, 2000);
  res.json({ ok: true });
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
  persistConfig({ projects });
  res.json({ ok: true, projects: config.projects });
});

app.delete("/api/projects/:name", (req, res) => {
  const projects = (configRaw.projects || []).filter((p) => p.name !== req.params.name);
  persistConfig({ projects });
  res.json({ ok: true, projects: config.projects });
});

// Pastas extras liberadas para os agentes (viram --add-dir). Resolve o
// bloqueio de sandbox sem precisar editar o ~/.claude/settings.json global.
app.post("/api/allowed-dirs", (req, res) => {
  const rawPath = (req.body.path || "").trim();
  if (!rawPath) return res.status(400).json({ error: "caminho é obrigatório" });

  const resolvedPath = expandHome(rawPath);
  if (!fs.existsSync(resolvedPath)) {
    return res.status(400).json({ error: `pasta não encontrada: ${resolvedPath}` });
  }

  const allowedDirs = (configRaw.allowedDirs || []).filter((d) => expandHome(d) !== resolvedPath);
  allowedDirs.push(resolvedPath);
  persistConfig({ allowedDirs });
  res.json({ ok: true, allowedDirs: config.allowedDirs });
});

app.delete("/api/allowed-dirs", (req, res) => {
  const target = expandHome((req.query.path || "").toString());
  const allowedDirs = (configRaw.allowedDirs || []).filter((d) => expandHome(d) !== target);
  persistConfig({ allowedDirs });
  res.json({ ok: true, allowedDirs: config.allowedDirs });
});

// Descarta a conversa de uma pasta (o próximo envio começa sessão nova).
app.delete("/api/threads", (req, res) => {
  const target = expandHome((req.query.path || "").toString());
  if (!target) return res.status(400).json({ error: "caminho é obrigatório" });
  clearThread(target);
  broadcastThread(target, null);
  res.json({ ok: true });
});

const server = app.listen(config.port, "127.0.0.1", () => {
  const url = `http://localhost:${config.port}`;
  console.log(`Claude Multi-Conta Dashboard rodando em ${url}`);
  console.log(`Binário do claude: ${CLAUDE_BIN}`);
  if (CLAUDE_BIN === "claude") {
    console.warn(
      "AVISO: não encontrei o binário 'claude' automaticamente. Se as tarefas " +
        "falharem com ENOENT, configure \"claudeBin\" no config.json com o caminho completo."
    );
  }
  if (process.platform === "darwin") {
    exec(`open ${url}`);
  }
});

server.on("error", (err) => {
  console.error(`Falha ao iniciar o servidor: ${err.message}`);
  process.exit(1);
});
