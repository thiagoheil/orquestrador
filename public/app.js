const state = {
  accounts: {},
  projects: [],
  recent: [],
  allowedDirs: [],
  threads: {},
  permissionMode: "acceptEdits",
  permissionModes: [],
};

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function setStatusBar(msg, isError) {
  const el = document.getElementById("statusBar");
  el.textContent = msg || "";
  el.classList.toggle("error", !!isError);
}

function appendLogLine(logEl, entry) {
  const div = document.createElement("div");
  div.className = `log-line kind-${entry.kind || "info"}`;
  div.textContent = entry.line;
  logEl.appendChild(div);
}

function getPanel(account) {
  return document.querySelector(`.panel[data-account="${account}"]`);
}

// Define a pasta atual e mantém o indicador de conversa em sincronia.
function setPathInput(value) {
  document.getElementById("pathInput").value = value;
  renderThreadInfo();
}

function updatePanelStatus(panel, status) {
  const badge = panel.querySelector(".status-badge");
  badge.className = `status-badge status-${status}`;
  badge.textContent = status;
  panel.querySelector(".stop-btn").classList.toggle("hidden", status !== "running");
}

function renderPanels(accounts, statuses) {
  const container = document.getElementById("panels");
  container.innerHTML = "";
  for (const [key, acc] of Object.entries(accounts)) {
    const s = statuses[key] || { status: "idle", lastTask: "-", activity: "-", log: [] };
    const panel = document.createElement("div");
    panel.className = "panel";
    panel.dataset.account = key;
    panel.innerHTML = `
      <div class="panel-header">
        <span class="panel-label">${escapeHtml(acc.label)}</span>
        <span class="panel-header-right">
          <button class="stop-btn hidden" type="button" title="Cancelar tarefa">■ parar</button>
          <span class="status-badge status-${s.status}">${s.status}</span>
        </span>
      </div>
      <div class="panel-meta">
        <div>configDir: <code>${escapeHtml(acc.configDir)}</code></div>
        <div>última tarefa: <span class="last-task">${escapeHtml(s.lastTask)}</span></div>
        <div>atividade: <span class="activity">${escapeHtml(s.activity)}</span></div>
      </div>
      <div class="log"></div>
    `;
    container.appendChild(panel);

    panel.querySelector(".stop-btn").addEventListener("click", async () => {
      await fetch("/api/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account: key }),
      });
    });
    updatePanelStatus(panel, s.status);

    const logEl = panel.querySelector(".log");
    for (const entry of s.log) appendLogLine(logEl, entry);
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function pathSuggestionItems() {
  const seen = new Set();
  const items = [];
  for (const item of [
    ...state.projects.map((p) => ({ label: p.name, value: p.path, hint: p.path })),
    ...state.recent.map((p) => ({ label: p, value: p, hint: "recente" })),
  ]) {
    if (seen.has(item.value)) continue;
    seen.add(item.value);
    items.push(item);
  }
  return items;
}

function showPathSuggestions() {
  const box = document.getElementById("pathSuggestions");
  const filter = document.getElementById("pathInput").value.trim().toLowerCase();
  const items = pathSuggestionItems().filter(
    (item) => !filter || item.label.toLowerCase().includes(filter) || item.value.toLowerCase().includes(filter)
  );

  if (!items.length) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }

  box.innerHTML = "";
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "suggestion-item";
    row.innerHTML = `<span class="suggestion-label">${escapeHtml(item.label)}</span><span class="suggestion-hint">${escapeHtml(item.hint)}</span>`;
    row.addEventListener("mousedown", (e) => {
      e.preventDefault();
      setPathInput(item.value);
      hidePathSuggestions();
    });
    box.appendChild(row);
  }
  box.classList.remove("hidden");
}

function hidePathSuggestions() {
  document.getElementById("pathSuggestions").classList.add("hidden");
}

document.getElementById("pathInput").addEventListener("input", () => {
  showPathSuggestions();
  renderThreadInfo();
});
document.getElementById("pathInput").addEventListener("focus", showPathSuggestions);
document.getElementById("pathInput").addEventListener("blur", hidePathSuggestions);
document.getElementById("pathInput").addEventListener("change", renderThreadInfo);

function renderAccountOverrideOptions() {
  const sel = document.getElementById("accountOverride");
  const current = sel.value;
  sel.innerHTML = '<option value="">auto</option>';
  for (const [key, acc] of Object.entries(state.accounts)) {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = acc.label;
    sel.appendChild(opt);
  }
  sel.value = current;
}

const PERMISSION_LABELS = {
  plan: "plan — só planeja, não executa",
  acceptEdits: "acceptEdits — aceita edições (padrão)",
  bypassPermissions: "bypassPermissions — ⚠ sem nenhuma restrição",
  auto: "auto",
  manual: "manual — pede aprovação (trava no -p)",
  dontAsk: "dontAsk",
};

function renderPermissionModes() {
  const sel = document.getElementById("permissionMode");
  const current = sel.value || state.permissionMode;
  sel.innerHTML = "";
  for (const mode of state.permissionModes) {
    const opt = document.createElement("option");
    opt.value = mode;
    opt.textContent = PERMISSION_LABELS[mode] || mode;
    sel.appendChild(opt);
  }
  sel.value = state.permissionModes.includes(current) ? current : state.permissionMode;
}

// Indicador de continuidade: mostra se a próxima mensagem vai continuar a
// conversa daquela pasta ou começar do zero.
function renderThreadInfo() {
  const el = document.getElementById("threadInfo");
  const path = document.getElementById("pathInput").value.trim();
  const thread = path ? state.threads[path] : null;
  const btn = document.getElementById("newConversationBtn");

  if (!thread || !thread.sessionId) {
    el.textContent = "conversa: nova (sem contexto anterior)";
    el.classList.remove("active");
    btn.classList.add("hidden");
    return;
  }
  const msgs = thread.mensagens || 0;
  const custo = thread.custoTotal ? ` · US$${thread.custoTotal.toFixed(2)}` : "";
  const conta = state.accounts[thread.accountKey]?.label || thread.accountKey;
  el.textContent = `conversa: continuando · ${msgs} msg${msgs === 1 ? "" : "s"}${custo} · ${conta}`;
  el.classList.add("active");
  btn.classList.remove("hidden");
}

function renderAllowedDirs() {
  const list = document.getElementById("allowedDirsList");
  list.innerHTML = "";
  if (!state.allowedDirs.length) {
    const li = document.createElement("li");
    li.className = "empty-hint";
    li.textContent = "nenhuma pasta extra liberada";
    list.appendChild(li);
    return;
  }
  for (const dir of state.allowedDirs) {
    const li = document.createElement("li");

    const pathSpan = document.createElement("span");
    pathSpan.className = "fav-path";
    pathSpan.textContent = dir;

    const removeBtn = document.createElement("button");
    removeBtn.className = "fav-remove";
    removeBtn.textContent = "remover";
    removeBtn.addEventListener("click", async () => {
      await fetch(`/api/allowed-dirs?path=${encodeURIComponent(dir)}`, { method: "DELETE" });
      await fetchState();
    });

    li.append(pathSpan, removeBtn);
    list.appendChild(li);
  }
}

function renderFavorites() {
  const list = document.getElementById("favoritesList");
  list.innerHTML = "";
  for (const p of state.projects) {
    const li = document.createElement("li");

    const useBtn = document.createElement("button");
    useBtn.className = "fav-use";
    useBtn.textContent = p.name;
    useBtn.addEventListener("click", () => {
      setPathInput(p.path);
    });

    const pathSpan = document.createElement("span");
    pathSpan.className = "fav-path";
    pathSpan.textContent = p.path;

    const removeBtn = document.createElement("button");
    removeBtn.className = "fav-remove";
    removeBtn.textContent = "remover";
    removeBtn.addEventListener("click", async () => {
      await fetch(`/api/projects/${encodeURIComponent(p.name)}`, { method: "DELETE" });
      await fetchState();
    });

    li.append(useBtn, pathSpan, removeBtn);
    list.appendChild(li);
  }
}

async function fetchState() {
  const res = await fetch("/api/state");
  const data = await res.json();
  state.accounts = data.accounts;
  state.projects = data.projects;
  state.recent = data.recent;
  state.allowedDirs = data.allowedDirs || [];
  state.threads = data.threads || {};
  state.permissionMode = data.permissionMode;
  state.permissionModes = data.permissionModes || [];
  renderPanels(data.accounts, data.state);
  renderFavorites();
  renderAllowedDirs();
  renderAccountOverrideOptions();
  renderPermissionModes();
  renderThreadInfo();
}

function connectEvents() {
  const es = new EventSource("/api/events");
  es.onmessage = (ev) => {
    const data = JSON.parse(ev.data);
    if (data.type === "log") {
      const panel = getPanel(data.account);
      if (!panel) return;
      const logEl = panel.querySelector(".log");
      appendLogLine(logEl, data);
      logEl.scrollTop = logEl.scrollHeight;
    } else if (data.type === "status") {
      const panel = getPanel(data.account);
      if (!panel) return;
      updatePanelStatus(panel, data.status);
      panel.querySelector(".last-task").textContent = data.lastTask;
      panel.querySelector(".activity").textContent = data.activity;
    } else if (data.type === "thread") {
      if (data.thread) state.threads[data.path] = data.thread;
      else delete state.threads[data.path];
      renderThreadInfo();
    }
  };
  es.onopen = () => setStatusBar("");
  es.onerror = () => setStatusBar("Conexão com o servidor perdida, tentando reconectar…", true);
}

async function sendTask() {
  const projectPath = document.getElementById("pathInput").value.trim();
  const task = document.getElementById("taskInput").value.trim();
  const account = document.getElementById("accountOverride").value;
  if (!task) return;

  const sendBtn = document.getElementById("sendBtn");
  sendBtn.disabled = true;
  sendBtn.textContent = "Enviando…";
  try {
    const res = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: projectPath,
        task,
        account: account || undefined,
        permissionMode: document.getElementById("permissionMode").value || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusBar(data.error, true);
      return;
    }
    setStatusBar(`Rota: ${projectPath || "(pasta atual)"} -> conta "${state.accounts[data.account].label}"`);
    document.getElementById("taskInput").value = "";
    await fetchState();
  } catch (err) {
    setStatusBar(`Falha ao enviar: ${err.message}`, true);
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = "Enviar";
  }
}

document.getElementById("sendBtn").addEventListener("click", sendTask);
document.getElementById("taskInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendTask();
  }
});

document.getElementById("favAddBtn").addEventListener("click", async () => {
  const name = document.getElementById("favName").value.trim();
  const path = document.getElementById("favPath").value.trim();
  if (!name || !path) return;
  const res = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, path }),
  });
  const data = await res.json();
  if (!res.ok) {
    setStatusBar(data.error, true);
    return;
  }
  document.getElementById("favName").value = "";
  document.getElementById("favPath").value = "";
  await fetchState();
});

// ---------------------------------------------------------------------
// Seletor nativo de pastas (abre o Finder do macOS via osascript no servidor)

async function saveFavorite(rawPath) {
  const path = (rawPath || "").trim();
  if (!path) {
    setStatusBar("Escolha ou digite uma pasta antes de favoritar.", true);
    return;
  }
  const defaultName = path.split("/").filter(Boolean).pop() || path;
  const name = window.prompt("Nome do favorito:", defaultName);
  if (name === null) return; // cancelou
  const res = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: name.trim() || defaultName, path }),
  });
  const data = await res.json();
  if (!res.ok) {
    setStatusBar(data.error, true);
    return;
  }
  setStatusBar(`Favorito "${name.trim() || defaultName}" salvo.`);
  await fetchState();
}

document.getElementById("browseBtn").addEventListener("click", async () => {
  const btn = document.getElementById("browseBtn");
  const start = document.getElementById("pathInput").value.trim();
  btn.disabled = true;
  try {
    const res = await fetch(`/api/pick-folder?start=${encodeURIComponent(start)}`);
    const data = await res.json();
    if (!res.ok) {
      setStatusBar(data.error, true);
      return;
    }
    if (data.cancelled) return;
    setPathInput(data.path);
    setStatusBar(`Pasta selecionada: ${data.path}`);
  } catch (err) {
    setStatusBar(`Falha ao abrir o seletor: ${err.message}`, true);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("favSaveBtn").addEventListener("click", () => {
  saveFavorite(document.getElementById("pathInput").value);
});

// ---------------------------------------------------------------------
// Continuidade de conversa

document.getElementById("newConversationBtn").addEventListener("click", async () => {
  const path = document.getElementById("pathInput").value.trim();
  if (!path) return;
  await fetch(`/api/threads?path=${encodeURIComponent(path)}`, { method: "DELETE" });
  delete state.threads[path];
  renderThreadInfo();
  setStatusBar("Conversa reiniciada — a próxima mensagem começa sem contexto anterior.");
});

// ---------------------------------------------------------------------
// Pastas liberadas para os agentes

async function addAllowedDir(rawPath) {
  const path = (rawPath || "").trim();
  if (!path) return;
  const res = await fetch("/api/allowed-dirs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  const data = await res.json();
  if (!res.ok) {
    setStatusBar(data.error, true);
    return;
  }
  document.getElementById("allowedDirPath").value = "";
  setStatusBar(`Pasta liberada: ${path}`);
  await fetchState();
}

document.getElementById("allowedDirAddBtn").addEventListener("click", () => {
  addAllowedDir(document.getElementById("allowedDirPath").value);
});

document.getElementById("allowedDirPickBtn").addEventListener("click", async () => {
  const res = await fetch("/api/pick-folder");
  const data = await res.json();
  if (data.path) document.getElementById("allowedDirPath").value = data.path;
});

fetchState().then(connectEvents);
