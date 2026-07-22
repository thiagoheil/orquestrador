const state = { accounts: {}, projects: [], recent: [] };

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
        <span class="status-badge status-${s.status}">${s.status}</span>
      </div>
      <div class="panel-meta">
        <div>configDir: <code>${escapeHtml(acc.configDir)}</code></div>
        <div>última tarefa: <span class="last-task">${escapeHtml(s.lastTask)}</span></div>
        <div>atividade: <span class="activity">${escapeHtml(s.activity)}</span></div>
      </div>
      <div class="log"></div>
    `;
    container.appendChild(panel);
    const logEl = panel.querySelector(".log");
    for (const entry of s.log) appendLogLine(logEl, entry);
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function renderPathOptions() {
  const datalist = document.getElementById("pathOptions");
  datalist.innerHTML = "";
  const seen = new Set();
  for (const item of [
    ...state.projects.map((p) => ({ label: p.name, value: p.path })),
    ...state.recent.map((p) => ({ label: p, value: p })),
  ]) {
    if (seen.has(item.value)) continue;
    seen.add(item.value);
    const opt = document.createElement("option");
    opt.value = item.value;
    opt.label = item.label;
    datalist.appendChild(opt);
  }
}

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

function renderFavorites() {
  const list = document.getElementById("favoritesList");
  list.innerHTML = "";
  for (const p of state.projects) {
    const li = document.createElement("li");

    const useBtn = document.createElement("button");
    useBtn.className = "fav-use";
    useBtn.textContent = p.name;
    useBtn.addEventListener("click", () => {
      document.getElementById("pathInput").value = p.path;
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
  renderPanels(data.accounts, data.state);
  renderFavorites();
  renderPathOptions();
  renderAccountOverrideOptions();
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
      const badge = panel.querySelector(".status-badge");
      badge.className = `status-badge status-${data.status}`;
      badge.textContent = data.status;
      panel.querySelector(".last-task").textContent = data.lastTask;
      panel.querySelector(".activity").textContent = data.activity;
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

  const res = await fetch("/api/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: projectPath, task, account: account || undefined }),
  });
  const data = await res.json();
  if (!res.ok) {
    setStatusBar(data.error, true);
    return;
  }
  setStatusBar(`Rota: ${projectPath || "(pasta atual)"} -> conta "${state.accounts[data.account].label}"`);
  document.getElementById("taskInput").value = "";
  await fetchState();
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
// Navegador de pastas (modal)

let browseDir = null;

async function loadBrowseDir(dir) {
  const res = await fetch(`/api/browse?dir=${encodeURIComponent(dir)}`);
  const data = await res.json();
  browseDir = data.dir;
  document.getElementById("browseCurrentDir").textContent = data.dir;
  document.getElementById("browseUpBtn").dataset.path = data.parent;

  const list = document.getElementById("browseList");
  list.innerHTML = "";
  for (const entry of data.entries) {
    const li = document.createElement("li");
    li.textContent = `📁 ${entry.name}`;
    li.dataset.path = entry.path;
    list.appendChild(li);
  }
}

document.getElementById("browseBtn").addEventListener("click", async () => {
  document.getElementById("browseModal").classList.remove("hidden");
  await loadBrowseDir(document.getElementById("pathInput").value || "~");
});

document.getElementById("browseList").addEventListener("dblclick", (e) => {
  const li = e.target.closest("li");
  if (li) loadBrowseDir(li.dataset.path);
});

document.getElementById("browseUpBtn").addEventListener("click", () => {
  loadBrowseDir(document.getElementById("browseUpBtn").dataset.path);
});

document.getElementById("browseSelectBtn").addEventListener("click", () => {
  document.getElementById("pathInput").value = browseDir;
  document.getElementById("browseModal").classList.add("hidden");
});

document.getElementById("browseCloseBtn").addEventListener("click", () => {
  document.getElementById("browseModal").classList.add("hidden");
});

fetchState().then(connectEvents);
