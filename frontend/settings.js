/* ═══ TRANG CẤU HÌNH — đọc/ghi /api/settings (SQLite) ═══ */
(function () {
  const $ = (id) => document.getElementById(id);
  const api = () => (location.port === "5173" ? "http://127.0.0.1:8123" : "");
  const toast = (m) => (window.YT && YT.toast ? YT.toast(m) : alert(m));

  const FIELDS = [
    ["cfgKey", "gemini_api_key"],
    ["cfgTextModel", "text_model"],
    ["cfgImageModel", "image_model"],
    ["cfgEngine", "studio_engine"],
    ["cfgLang", "transcript_lang"],
  ];

  async function load() {
    try {
      const r = await fetch(api() + "/api/settings");
      const d = await r.json();
      // migrate key cũ từ localStorage (lần đầu sau nâng cấp)
      try {
        const old = localStorage.getItem("yt_gem_key") || "";
        if (old && !d.gemini_api_key) {
          await fetch(api() + "/api/settings", {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: "gemini_api_key", value: old }),
          });
          d.gemini_api_key = old;
          localStorage.removeItem("yt_gem_key");
        }
      } catch {}
      for (const [id, k] of FIELDS) {
        if ($(id) && d[k] !== undefined) $(id).value = d[k] || "";
      }
      if (window.YT && YT.refreshSettings) YT.refreshSettings(true);
      $("cfgSaveMsg").textContent = "";
      refreshCgStatus();
      loadPrompts();
    } catch (e) {
      $("cfgSaveMsg").textContent = "Không tải được cấu hình: " + e.message;
    }
  }

  async function putKey(key, value) {
    const r = await fetch(api() + "/api/settings", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, value }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
    return d;
  }

  async function save() {
    const btn = $("cfgSaveBtn");
    btn.disabled = true; btn.textContent = "◌ ĐANG LƯU…";
    try {
      for (const [id, k] of FIELDS) await putKey(k, $(id).value.trim());
      if (window.YT && YT.refreshSettings) await YT.refreshSettings(true);
      $("cfgSaveMsg").textContent = "Đã lưu ✓";
      toast("Đã lưu cấu hình");
    } catch (e) {
      $("cfgSaveMsg").textContent = "Lỗi lưu: " + e.message;
      toast("Lỗi lưu: " + e.message);
    } finally {
      btn.disabled = false; btn.textContent = "■ LƯU CẤU HÌNH";
    }
  }

  async function testKey() {
    const msg = $("cfgKeyMsg");
    const key = $("cfgKey").value.trim();
    if (!key) { msg.textContent = "Nhập key trước đã."; return; }
    msg.textContent = "đang kiểm tra key…";
    try {
      const r = await fetch(api() + "/api/settings/test-key", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: key }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
      msg.textContent = "Key OK ✓ (thấy " + (d.models || []).length + " models text). Lưu lại để dùng.";
      toast("Key hợp lệ");
    } catch (e) {
      msg.textContent = "Key lỗi: " + String(e.message).slice(0, 200);
    }
  }

  /* ---------- ChatGPT web login (chuyển từ Studio sang đây) ---------- */
  let cgTimer = null;
  function cgStatusEls() {
    // cfgCgStatus là chính; giữ tương thích nếu Studio còn span cũ
    return [$("cfgCgStatus"), $("cgStatus")].filter(Boolean);
  }
  function setCgStatus(text, ok) {
    for (const el of cgStatusEls()) {
      el.textContent = text;
      el.classList.toggle("ok", !!ok);
    }
  }
  async function refreshCgStatus() {
    const els = cgStatusEls();
    if (!els.length) return;
    try {
      const r = await fetch(api() + "/api/chatgpt/status");
      const d = await r.json();
      if (!d.installed) { setCgStatus("chatgpt: chưa chạy cg-server (node backend/cg-server/server.js)", false); return; }
      if (d.login_running) { setCgStatus("chatgpt: đang chờ login…", false); return; }
      if (d.logged_in) setCgStatus("chatgpt: đã login ✓", true);
      else setCgStatus("chatgpt: chưa login", false);
    } catch { setCgStatus("chatgpt: …", false); }
  }
  async function cgLogin() {
    const btn = $("cfgCgLogin");
    if (btn) { btn.disabled = true; btn.textContent = "◌ ĐANG MỞ CHROME…"; }
    try {
      const r = await fetch(api() + "/api/chatgpt/login", { method: "POST" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
      toast("Đã mở Chrome — đăng nhập ChatGPT trong 180s");
      refreshCgStatus();
      clearInterval(cgTimer);
      cgTimer = setInterval(async () => {
        await refreshCgStatus();
        const t = ($("cfgCgStatus") || {}).textContent || "";
        if (t.includes("đã login") || t.includes("chưa chạy")) clearInterval(cgTimer);
      }, 4000);
      setTimeout(() => clearInterval(cgTimer), 200000);
    } catch (e) { toast("Lỗi: " + e.message); }
    finally { if (btn) { btn.disabled = false; btn.textContent = "◇ ĐĂNG NHẬP CHATGPT"; } }
  }

  /* ---------- Tab Prompt: toàn bộ template LLM + gen ảnh ---------- */
  const promptState = { items: [], titles: {}, q: "" };

  async function loadPrompts() {
    const box = $("cfgPromptList");
    if (!box) return;
    if (!promptState.items.length) box.innerHTML = '<div class="empty-note">Đang tải prompts…</div>';
    try {
      const r = await fetch(api() + "/api/prompts");
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
      promptState.items = d.prompts || [];
      promptState.titles = d.group_titles || {};
      const nCustom = promptState.items.filter((p) => p.is_custom).length;
      if ($("cfgPromptCount")) $("cfgPromptCount").textContent = `${d.total} prompt · ${nCustom} đã sửa`;
      renderPrompts();
    } catch (e) {
      box.innerHTML = '<div class="empty-note">Không tải được prompts: ' + escHtml(e.message) + "</div>";
    }
  }

  function escHtml(s) {
    return String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  function renderPrompts() {
    const box = $("cfgPromptList");
    if (!box) return;
    const q = (promptState.q || "").trim().toLowerCase();
    const rows = promptState.items.filter((p) =>
      !q || (p.title + " " + p.key + " " + (p.description || "")).toLowerCase().includes(q));
    if (!rows.length) { box.innerHTML = '<div class="empty-note">Không có prompt nào khớp.</div>'; return; }
    const groups = {};
    rows.forEach((p) => { (groups[p.group] = groups[p.group] || []).push(p); });
    box.innerHTML = Object.keys(groups).map((g) =>
      `<div class="pr-group">▸ ${(promptState.titles[g] || g).toUpperCase()} (${groups[g].length})</div>` +
      groups[g].map((p) =>
        `<div class="pr-card" data-key="${escHtml(p.key)}">` +
        `<div class="pr-head"><b>${escHtml(p.title)}</b>` +
        (p.is_custom ? `<span class="pill acc">đã sửa</span>` : `<span class="pill">mặc định</span>`) + `</div>` +
        `<div class="hint">${escHtml(p.description || "")}<br>Biến: ` +
        (p.variables || []).map((v) => `<code>$${escHtml(v)}</code>`).join(" ") + ` <span class="dim">· key: ${escHtml(p.key)}</span></div>` +
        `<textarea class="pr-edit" rows="8" spellcheck="false">${escHtml(p.template)}</textarea>` +
        `<div class="pr-acts"><button class="pr-save">■ LƯU</button><button class="pr-reset" title="Về template mặc định trong code">↩ RESET</button><span class="pr-msg"></span></div>` +
        `</div>`).join("")
    ).join("");
    box.querySelectorAll(".pr-card").forEach((card) => {
      const key = card.dataset.key;
      const ta = card.querySelector(".pr-edit");
      const msg = card.querySelector(".pr-msg");
      card.querySelector(".pr-save").onclick = async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true; msg.textContent = "đang lưu…"; msg.className = "pr-msg";
        try {
          const r = await fetch(api() + "/api/prompts/" + encodeURIComponent(key), {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ template: ta.value }),
          });
          const d = await r.json();
          if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
          msg.textContent = "Đã lưu ✓ — áp dụng cho lần chạy sau";
          msg.className = "pr-msg ok";
          toast("Đã lưu prompt " + key);
          loadPrompts();
        } catch (err) { msg.textContent = "Lỗi: " + err.message; msg.className = "pr-msg err"; }
        finally { btn.disabled = false; }
      };
      card.querySelector(".pr-reset").onclick = async (e) => {
        const btn = e.currentTarget;
        if (!confirm(`Reset prompt "${key}" về mặc định trong code?`)) return;
        btn.disabled = true;
        try {
          const r = await fetch(api() + "/api/prompts/" + encodeURIComponent(key) + "/reset", { method: "POST" });
          const d = await r.json();
          if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
          ta.value = d.template || "";
          msg.textContent = "Đã reset về mặc định";
          msg.className = "pr-msg ok";
          loadPrompts();
        } catch (err) { msg.textContent = "Lỗi: " + err.message; msg.className = "pr-msg err"; }
        finally { btn.disabled = false; }
      };
    });
  }

  function bind() {
    if (window.__settingsBound) return;
    window.__settingsBound = true;
    $("cfgSaveBtn").onclick = save;
    $("cfgKeyTest").onclick = testKey;
    $("cfgKeyShow").onclick = () => {
      $("cfgKey").type = $("cfgKey").type === "password" ? "text" : "password";
    };
    if ($("cfgCgLogin")) $("cfgCgLogin").onclick = cgLogin;
    if ($("cfgPromptReload")) $("cfgPromptReload").onclick = () => loadPrompts();
    if ($("cfgPromptSearch")) $("cfgPromptSearch").addEventListener("input", (e) => {
      promptState.q = e.target.value;
      renderPrompts();
    });
  }

  document.addEventListener("DOMContentLoaded", bind);
  if (document.readyState !== "loading") bind();
  window.SettingsPage = { load, refreshCgStatus };
})();
