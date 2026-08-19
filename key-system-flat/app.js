const state = { token: localStorage.getItem("smooth_token") || null };

const el = (id) => document.getElementById(id);

function showToast(msg) {
  const t = el("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.add("hidden"), 2500);
}

function fmtDate(d) {
  if (!d) return "-";
  return new Date(d).toLocaleString("pt-BR");
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(opts.headers || {})
    }
  });
  if (res.status === 401) {
    logout();
    throw new Error("Sessao expirada");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Erro na requisicao");
  return data;
}

function logout() {
  state.token = null;
  localStorage.removeItem("smooth_token");
  el("dashboard-screen").classList.add("hidden");
  el("login-screen").classList.remove("hidden");
}

function showDashboard() {
  el("login-screen").classList.add("hidden");
  el("dashboard-screen").classList.remove("hidden");
  loadKeys();
}

// ---------- LOGIN ----------
el("login-btn").addEventListener("click", doLogin);
el("password-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") doLogin();
});

async function doLogin() {
  const password = el("password-input").value;
  el("login-error").textContent = "";
  try {
    const data = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password })
    });
    state.token = data.token;
    localStorage.setItem("smooth_token", data.token);
    showDashboard();
  } catch (e) {
    el("login-error").textContent = "Senha incorreta.";
  }
}

el("logout-btn").addEventListener("click", logout);

// ---------- LISTAGEM ----------
let searchTimer;
el("search-input").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadKeys, 300);
});

function statusOf(license) {
  if (license.status === "banned") return "banned";
  if (license.expires_at && new Date(license.expires_at) < new Date()) return "expired";
  return "active";
}

async function loadKeys() {
  const q = el("search-input").value.trim();
  try {
    const data = await api(`/api/keys${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    renderKeys(data.licenses);
  } catch (e) {
    showToast(e.message);
  }
}

function renderKeys(licenses) {
  const tbody = el("keys-tbody");
  tbody.innerHTML = "";
  el("empty-state").classList.toggle("hidden", licenses.length > 0);

  for (const lic of licenses) {
    const status = statusOf(lic);
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><span class="key-code" title="Clique para copiar">${lic.license_key}</span></td>
      <td><span class="badge ${status}">${status}</span></td>
      <td>${lic.hwid ? `<span class="key-code">${lic.hwid}</span>` : '<span class="hwid-empty">nao vinculado</span>'}</td>
      <td>${lic.note || "-"}</td>
      <td>${fmtDate(lic.created_at)}</td>
      <td>${lic.expires_at ? fmtDate(lic.expires_at) : "nunca"}</td>
      <td>${lic.last_seen_at ? fmtDate(lic.last_seen_at) : "-"}</td>
      <td class="row-actions">
        <button data-action="reset" data-key="${lic.license_key}">Restaurar HWID</button>
        ${
          lic.status === "banned"
            ? `<button data-action="unban" data-key="${lic.license_key}">Desbanir</button>`
            : `<button data-action="ban" data-key="${lic.license_key}" class="warn">Banir</button>`
        }
        <button data-action="delete" data-key="${lic.license_key}" class="danger">Excluir</button>
      </td>
    `;
    tbody.appendChild(tr);
  }

  tbody.querySelectorAll(".key-code").forEach((elm) => {
    elm.addEventListener("click", () => {
      navigator.clipboard.writeText(elm.textContent);
      showToast("Copiado!");
    });
  });

  tbody.querySelectorAll("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => handleAction(btn.dataset.action, btn.dataset.key));
  });
}

async function handleAction(action, key) {
  try {
    if (action === "reset") {
      if (!confirm(`Restaurar (desvincular) o HWID da key ${key}?`)) return;
      await api(`/api/keys/${encodeURIComponent(key)}/reset-hwid`, { method: "POST" });
      showToast("HWID restaurado.");
    } else if (action === "ban") {
      await api(`/api/keys/${encodeURIComponent(key)}/ban`, { method: "POST" });
      showToast("Key banida.");
    } else if (action === "unban") {
      await api(`/api/keys/${encodeURIComponent(key)}/unban`, { method: "POST" });
      showToast("Key desbanida.");
    } else if (action === "delete") {
      if (!confirm(`Excluir definitivamente a key ${key}?`)) return;
      await api(`/api/keys/${encodeURIComponent(key)}`, { method: "DELETE" });
      showToast("Key excluida.");
    }
    loadKeys();
  } catch (e) {
    showToast(e.message);
  }
}

// ---------- CRIAR KEY ----------
el("create-key-btn").addEventListener("click", () => {
  el("new-note").value = "";
  el("new-expires").value = "";
  el("create-modal").classList.remove("hidden");
});
el("cancel-create").addEventListener("click", () => {
  el("create-modal").classList.add("hidden");
});
el("confirm-create").addEventListener("click", async () => {
  const note = el("new-note").value.trim();
  const expires_in_days = el("new-expires").value ? Number(el("new-expires").value) : null;
  try {
    const data = await api("/api/keys", {
      method: "POST",
      body: JSON.stringify({ note, expires_in_days })
    });
    el("create-modal").classList.add("hidden");
    showToast(`Key criada: ${data.license.license_key}`);
    loadKeys();
  } catch (e) {
    showToast(e.message);
  }
});

// ---------- INIT ----------
if (state.token) {
  showDashboard();
}
