const state = {
  accounts: {},
  projects: [],
  recent: [],
  allowedDirs: [],
  threads: {},
  activeFolders: {}, // conta -> pasta da conversa ativa (pra caixa de resposta do painel)
  permissionMode: "acceptEdits",
  permissionModes: [],
};

const escapeHtml = window.md.escapeHtml;

function setStatusBar(msg, isError) {
  const el = document.getElementById("statusBar");
  el.textContent = msg || "";
  el.classList.toggle("error", !!isError);
}

// ---------------------------------------------------------------------
// Renderização das mensagens
//
// Cada evento do stream vira um bloco com papel próprio: mensagem do usuário,
// resposta do Claude (markdown renderado), chamada de ferramenta, resultado
// recolhível, rodapé de conclusão, erro ou linha de sistema.

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function formatTime(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function copyToClipboard(text, btn) {
  navigator.clipboard
    .writeText(text)
    .then(() => {
      if (!btn) return;
      const original = btn.textContent;
      btn.textContent = "copiado";
      btn.classList.add("copied");
      setTimeout(() => {
        btn.textContent = original;
        btn.classList.remove("copied");
      }, 1200);
    })
    .catch(() => setStatusBar("Não consegui copiar para a área de transferência.", true));
}

// Cabeçalho comum das mensagens "faladas" (usuário, Claude, resposta final):
// papel + horário + botão de copiar o texto original em markdown.
function messageHeader(role, entry) {
  const head = el("div", "msg-head");
  head.append(el("span", "msg-role", role), el("time", "msg-time", formatTime(entry.ts)));

  const copyBtn = el("button", "msg-copy", "copiar");
  copyBtn.type = "button";
  copyBtn.title = "Copiar o texto original (markdown)";
  copyBtn.addEventListener("click", () => copyToClipboard(entry.line || "", copyBtn));
  head.appendChild(copyBtn);

  return head;
}

function renderProse(entry, role, kind) {
  const msg = el("article", `msg msg-${kind}`);
  const body = el("div", "msg-body prose");
  body.innerHTML = window.md.render(entry.line);
  msg.append(messageHeader(role, entry), body);
  return msg;
}

function renderUser(entry) {
  const msg = el("article", "msg msg-user");
  const body = el("div", "msg-body msg-text", entry.line);

  const meta = el("div", "msg-chips");
  if (entry.pasta) {
    const chip = el("span", "chip chip-path");
    chip.title = entry.pasta;
    chip.textContent = entry.pasta.split("/").filter(Boolean).pop() || entry.pasta;
    meta.appendChild(chip);
  }
  if (entry.permissao) meta.appendChild(el("span", "chip", entry.permissao));
  if (entry.conversa) {
    meta.appendChild(el("span", `chip chip-${entry.conversa}`, `conversa ${entry.conversa}`));
  }

  msg.append(messageHeader("Você", entry), body, meta);
  return msg;
}

function renderTool(entry) {
  const msg = el("article", "msg msg-tool");
  msg.append(el("span", "tool-mark", "▸"), el("span", "tool-name", entry.tool || entry.line));
  if (entry.arg) {
    const arg = el("span", "tool-arg", entry.arg);
    arg.title = entry.arg;
    msg.appendChild(arg);
  }
  return msg;
}

function renderToolResult(entry) {
  const msg = el("article", "msg msg-tool-result");
  const preview = entry.preview || entry.line || "";
  const full = entry.full || preview;

  const row = el("button", "tr-row");
  row.type = "button";
  row.append(el("span", "tr-mark", "▸"), el("span", "tr-preview", preview));

  const detail = el("pre", "tr-full hidden", full);
  row.addEventListener("click", () => {
    const hidden = detail.classList.toggle("hidden");
    row.querySelector(".tr-mark").textContent = hidden ? "▸" : "▾";
    row.classList.toggle("open", !hidden);
  });

  // Só vale expandir se houver mais texto do que a prévia já mostra.
  if (full.length <= preview.length) row.classList.add("no-detail");

  msg.append(row, detail);
  return msg;
}

function renderDone(entry) {
  const msg = el("article", "msg msg-done");
  msg.append(el("span", "done-mark", "✓"), el("span", "done-label", "concluído"));
  for (const value of [entry.turns, entry.secs, entry.cost]) {
    if (value) msg.appendChild(el("span", "chip", value));
  }
  return msg;
}

function renderError(entry) {
  const msg = el("article", "msg msg-error");
  msg.append(el("span", "err-mark", "!"), el("span", "err-text", entry.line));
  return msg;
}

function renderSystem(entry) {
  return el("article", "msg msg-system", entry.line);
}

function renderEntry(entry) {
  switch (entry.kind) {
    case "user":
      return renderUser(entry);
    case "assistant":
      return renderProse(entry, "Claude", "assistant");
    case "result":
      return renderProse(entry, "Resposta final", "result");
    case "tool":
      return renderTool(entry);
    case "tool_result":
      return renderToolResult(entry);
    case "done":
      return renderDone(entry);
    case "error":
      return renderError(entry);
    default:
      return renderSystem(entry);
  }
}

// Só rola sozinho se o usuário já estava no fim — senão puxaria a leitura dele
// pra baixo toda vez que uma linha nova chegasse.
function appendLogLine(panel, entry) {
  const logEl = panel.querySelector(".log");
  const atBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 60;

  panel.entries.push(entry);
  logEl.querySelector(".log-empty")?.remove();
  logEl.appendChild(renderEntry(entry));

  if (atBottom) logEl.scrollTop = logEl.scrollHeight;
}

// Transcrição da conversa em markdown, pronta pra colar em qualquer lugar.
function entriesToMarkdown(entries, accountLabel) {
  const out = [`# Conversa — ${accountLabel}`, ""];
  for (const entry of entries) {
    const time = formatTime(entry.ts);
    switch (entry.kind) {
      case "user":
        out.push(`## Você (${time})`, "", entry.line, "");
        break;
      case "assistant":
        out.push(`## Claude (${time})`, "", entry.line, "");
        break;
      case "result":
        out.push(`## Resposta final (${time})`, "", entry.line, "");
        break;
      case "tool":
        out.push(`- \`${entry.tool}\`${entry.arg ? ` — ${entry.arg}` : ""}`);
        break;
      case "error":
        out.push(`> ⚠ ${entry.line}`, "");
        break;
      case "done":
        out.push("", `_${entry.line}_`, "");
        break;
      default:
        break;
    }
  }
  return out.join("\n");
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
  panel.classList.toggle("running", status === "running");
  panel.querySelector(".stop-btn").classList.toggle("hidden", status !== "running");
}

function renderPanels(accounts, statuses) {
  const container = document.getElementById("panels");
  container.innerHTML = "";
  container.classList.remove("has-focus");

  for (const [key, acc] of Object.entries(accounts)) {
    const s = statuses[key] || { status: "idle", lastTask: "-", activity: "-", log: [] };
    const panel = document.createElement("div");
    panel.className = "panel";
    panel.dataset.account = key;
    panel.entries = [];
    panel.innerHTML = `
      <div class="panel-header">
        <span class="panel-label">${escapeHtml(acc.label)}</span>
        <span class="panel-header-right">
          <button class="icon-btn focus-btn" type="button" title="Ampliar este painel">⤢</button>
          <button class="stop-btn hidden" type="button" title="Cancelar tarefa">■ parar</button>
          <span class="status-badge status-${s.status}">${s.status}</span>
        </span>
      </div>
      <div class="panel-meta">
        <div class="meta-activity"><span class="dot"></span><span class="activity">${escapeHtml(s.activity)}</span></div>
        <div class="meta-dim" title="${escapeHtml(acc.configDir)}">${escapeHtml(acc.configDir)}</div>
      </div>
      <div class="panel-toolbar">
        <label class="toggle"><input type="checkbox" class="compact-toggle" /> só as respostas</label>
        <button class="icon-btn copy-all-btn" type="button" title="Copiar a conversa em markdown">copiar conversa</button>
      </div>
      <div class="log"><div class="log-empty">nenhuma mensagem ainda</div></div>
      <div class="panel-reply">
        <div class="reply-info"></div>
        <div class="reply-row">
          <textarea class="reply-input" rows="1" placeholder="responder nesta conversa… (Enter envia)"></textarea>
          <button class="reply-send" type="button">responder</button>
        </div>
      </div>
    `;
    container.appendChild(panel);

    panel.querySelector(".stop-btn").addEventListener("click", async () => {
      await fetch("/api/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account: key }),
      });
    });

    // Foco: some com os outros painéis pra dar largura de leitura a este.
    panel.querySelector(".focus-btn").addEventListener("click", () => {
      const wasFocused = panel.classList.contains("focused");
      for (const p of container.querySelectorAll(".panel")) p.classList.remove("focused");
      container.classList.toggle("has-focus", !wasFocused);
      panel.classList.toggle("focused", !wasFocused);
    });

    panel.querySelector(".compact-toggle").addEventListener("change", (e) => {
      panel.querySelector(".log").classList.toggle("compact", e.target.checked);
    });

    panel.querySelector(".copy-all-btn").addEventListener("click", (e) => {
      copyToClipboard(entriesToMarkdown(panel.entries, acc.label), e.currentTarget);
    });

    // Botão "copiar" dos blocos de código, delegado (eles nascem via innerHTML).
    panel.querySelector(".log").addEventListener("click", (e) => {
      const btn = e.target.closest(".md-code-copy");
      if (btn) copyToClipboard(btn.dataset.copy || "", btn);
    });

    // Caixa de resposta: continua a conversa ATIVA desta conta, sempre na conta
    // e pasta certas — sem depender do seletor global.
    const replyInput = panel.querySelector(".reply-input");
    const replySend = panel.querySelector(".reply-send");
    const doReply = () => sendReply(key, replyInput);
    replySend.addEventListener("click", doReply);
    replyInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        doReply();
      }
    });

    updatePanelStatus(panel, s.status);
    for (const entry of s.log) appendLogLine(panel, entry);
    const logEl = panel.querySelector(".log");
    logEl.scrollTop = logEl.scrollHeight;
    updateReplyBox(key);
  }
}

// Mostra/oculta a caixa de resposta conforme a conta tem (ou não) conversa
// ativa, e exibe qual conversa é (pasta + nº de mensagens).
function updateReplyBox(accountKey) {
  const panel = getPanel(accountKey);
  if (!panel) return;
  const folder = state.activeFolders[accountKey];
  const info = panel.querySelector(".reply-info");
  const input = panel.querySelector(".reply-input");
  const send = panel.querySelector(".reply-send");

  if (!folder) {
    info.textContent = "sem conversa ativa — inicie uma na barra abaixo";
    info.classList.remove("active");
    input.disabled = true;
    send.disabled = true;
    input.placeholder = "inicie uma conversa na barra abaixo";
    return;
  }
  const thread = state.threads[folder];
  const msgs = thread?.mensagens || 0;
  const nome = folder.split("/").filter(Boolean).pop() || folder;
  info.textContent = `↳ ${nome}${msgs ? ` · ${msgs} msg${msgs === 1 ? "" : "s"}` : ""}`;
  info.title = folder;
  info.classList.add("active");
  input.disabled = false;
  send.disabled = false;
  input.placeholder = "responder nesta conversa… (Enter envia)";
}

async function sendReply(accountKey, inputEl) {
  const task = inputEl.value.trim();
  if (!task) return;
  const send = getPanel(accountKey)?.querySelector(".reply-send");
  if (send) {
    send.disabled = true;
    send.textContent = "enviando…";
  }
  try {
    const res = await fetch("/api/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        account: accountKey,
        task,
        permissionMode: document.getElementById("permissionMode").value || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusBar(data.error, true);
      return;
    }
    inputEl.value = "";
  } catch (err) {
    setStatusBar(`Falha ao responder: ${err.message}`, true);
  } finally {
    if (send) {
      send.disabled = false;
      send.textContent = "responder";
    }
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

// Trocar a conta no seletor global muda se o envio continuaria ou recomeçaria
// a conversa daquela pasta — reflita isso no aviso na hora.
document.getElementById("accountOverride").addEventListener("change", renderThreadInfo);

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
  el.classList.remove("active", "warn");

  if (!thread || !thread.sessionId) {
    el.textContent = "conversa: nova (sem contexto anterior)";
    btn.classList.add("hidden");
    return;
  }
  const msgs = thread.mensagens || 0;
  const custo = thread.custoTotal ? ` · US$${thread.custoTotal.toFixed(2)}` : "";
  const conta = state.accounts[thread.accountKey]?.label || thread.accountKey;
  btn.classList.remove("hidden");

  // Se o seletor global aponta pra OUTRA conta, enviar por aqui recomeçaria do
  // zero (a sessão pertence à conta que a criou). Avisa em vez de fingir que
  // continua. Para continuar de verdade, use a caixa de resposta do painel.
  const override = document.getElementById("accountOverride").value;
  if (override && override !== thread.accountKey) {
    const contaSel = state.accounts[override]?.label || override;
    el.textContent = `⚠ esta pasta tem conversa em "${conta}"; enviar como "${contaSel}" começa do zero — responda pelo painel do ${conta}`;
    el.classList.add("warn");
    return;
  }
  el.textContent = `conversa: continuando · ${msgs} msg${msgs === 1 ? "" : "s"}${custo} · ${conta}`;
  el.classList.add("active");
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
  state.activeFolders = data.activeFolders || {};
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
      appendLogLine(panel, data);
    } else if (data.type === "status") {
      const panel = getPanel(data.account);
      if (!panel) return;
      updatePanelStatus(panel, data.status);
      panel.querySelector(".activity").textContent = data.activity;
      if (data.projectPath) {
        state.activeFolders[data.account] = data.projectPath;
        updateReplyBox(data.account);
      }
    } else if (data.type === "thread") {
      if (data.thread) state.threads[data.path] = data.thread;
      else delete state.threads[data.path];
      renderThreadInfo();
      // Atualiza os contadores da caixa de resposta de quem estiver nessa pasta.
      for (const acc of Object.keys(state.activeFolders)) {
        if (state.activeFolders[acc] === data.path) updateReplyBox(acc);
      }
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
