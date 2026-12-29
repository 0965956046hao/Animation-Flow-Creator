const $ = (id) => document.getElementById(id);
const API = location.port === "5173" ? "http://127.0.0.1:8123" : ""; // client rời (5173) gọi về BE 8123; cùng origin thì ""

const state = { data: null, filter: "", grouped: false };

function log(msg, cls = "") {
  const box = $("logBox");
  const t = new Date().toLocaleTimeString("vi-VN", { hour12: false });
  const div = document.createElement("div");
  if (cls) div.className = cls;
  div.textContent = `[${t}] ${msg}`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 2200);
}
function setStatus(mode, text) {
  const pill = $("statusPill");
  pill.className = "status-pill " + (mode || "");
  $("statusText").textContent = text;
}
function setSteps(n) {
  // pipeline header đã bỏ — giữ hàm như no-op để không phải sửa mọi chỗ gọi
  ["step1", "step2", "step3"].forEach((id, i) => {
    const el = $(id);
    if (el) el.classList.toggle("active", i < n);
  });
}
function fmtNum(n) {
  if (n == null) return "—";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(n);
}
function fmtDur(sec) {
  if (sec == null) return "—";
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}
function fmtTs(sec) {
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}
function fmtDate(yyyymmdd) {
  if (!yyyymmdd) return "—";
  return `${yyyymmdd.slice(6)}/${yyyymmdd.slice(4, 6)}/${yyyymmdd.slice(0, 4)}`;
}
function esc(s) {
  return (s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

// clock
setInterval(() => {
  $("clock").textContent = new Date().toLocaleTimeString("vi-VN", { hour12: false });
}, 1000);

// health check
fetch(API + "/api/health").then(r => r.json()).then(() => {
  $("sbApi").textContent = "api: online";
  log("API connected.", "ok");
}).catch(() => {
  $("sbApi").textContent = "api: offline?";
  log("Không kết nối được API — đã chạy backend chưa?", "err");
});

// ── VIEW ROUTER: projects <-> workspace <-> studio <-> settings <-> library ──
function showView(v) {
  const isProj = v === "projects";
  const isWs = v === "workspace";
  const isSt = v === "studio";
  const isCfg = v === "settings";
  const isLib = v === "library";
  $("projectsPage").classList.toggle("hidden", !isProj);
  $("main").classList.toggle("hidden", !isWs);
  if ($("studioPage")) $("studioPage").classList.toggle("hidden", !isSt);
  if ($("settingsPage")) $("settingsPage").classList.toggle("hidden", !isCfg);
  if ($("libraryPage")) $("libraryPage").classList.toggle("hidden", !isLib);
  // Vào xử lý / studio thì bỏ luôn sidebar module bên trái để rộng full
  $("sidebar").classList.toggle("hidden", !(isProj || isCfg || isLib));
  $("backBtn").classList.toggle("hidden", isProj);
  if ($("studioBtn")) $("studioBtn").classList.toggle("hidden", !(isWs || isSt));
  $("navProjects").classList.toggle("active", isProj);
  $("navWorkspace").classList.toggle("active", isWs || isSt);
  if ($("navSettings")) $("navSettings").classList.toggle("active", isCfg);
  if ($("navLibrary")) $("navLibrary").classList.toggle("active", isLib);
  $("sideView").textContent = isSt ? "studio" : (isCfg ? "settings" : (isLib ? "library" : (isProj ? "projects" : "workspace")));
  if (isProj) loadProjects();
  if (isSt && window.StudioBoard) window.StudioBoard.open();
  if (isCfg && window.SettingsPage) window.SettingsPage.load();
  if (isLib && window.MediaLibrary) window.MediaLibrary.load();
}
if ($("navLibrary")) $("navLibrary").onclick = () => showView("library");
if ($("navSettings")) $("navSettings").onclick = () => showView("settings");
if ($("settingsBtn")) $("settingsBtn").onclick = () => showView("settings");
if ($("goSettingsBtn")) $("goSettingsBtn").onclick = () => showView("settings");
$("studioBtn").onclick = () => {
  if (!state.data) return toast("Chưa mở project nào — chọn 1 project trước");
  showView("studio");
};
if ($("openStudioBtn")) $("openStudioBtn").onclick = () => {
  if (!state.data) return toast("RUN EXTRACT video trước đã");
  showView("studio");
};
$("backBtn").onclick = () => showView("projects");
$("navProjects").onclick = () => showView("projects");
$("navWorkspace").onclick = () => {
  if (!state.data) return toast("Chưa mở project nào — chọn 1 project để vào workspace");
  showView("workspace");
};

// ── PROJECTS (lưu server) ──
async function apiSaveProject(patch) {
  try {
    await fetch(API + "/api/projects/save", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_id: state.data.video_id, ...patch }),
    });
  } catch (e) { log("save project lỗi: " + e.message, "err"); }
}
const projCache = { items: [], project: "" };
async function loadProjects() {
  const grid = $("projGrid");
  try {
    const r = await fetch(API + "/api/projects");
    const d = await r.json();
    projCache.items = d.projects || [];
    renderProjects();
  } catch (e) {
    grid.innerHTML = '<div class="empty-note">Không tải được projects: ' + esc(e.message) + "</div>";
  }
}
function renderProjects() {
  const grid = $("projGrid");
  const items = projCache.items;
  const sel = $("projFilter");
  if (sel) {
    const cur = projCache.project || "";
    sel.innerHTML = '<option value="">Tất cả project</option>' +
      items.map((p) => {
        const t = (p.title || p.video_id || "").slice(0, 60);
        return `<option value="${esc(p.video_id)}">${esc(t)}</option>`;
      }).join("");
    sel.value = cur;
  }
  const rows = items.filter((p) => !projCache.project || p.video_id === projCache.project);
  $("projCount").textContent = `${items.length} project` + (projCache.project ? ` · lọc: ${rows.length}` : "");
  if (!items.length) {
    grid.innerHTML = '<div class="empty-note">Chưa có project nào.<br>Paste link YouTube ở thanh trên rồi RUN — project tự lưu vào đây.</div>';
    return;
  }
  if (!rows.length) {
    grid.innerHTML = '<div class="empty-note">Không có project nào khớp bộ lọc.</div>';
    return;
  }
  grid.innerHTML = "";
  rows.forEach((p) => {
      const card = document.createElement("div");
      card.className = "proj-card";
      card.innerHTML = `${p.thumbnail ? `<img src="${p.thumbnail}" loading="lazy" />` : ""}` +
        `<div class="pb"><b>${esc(p.title)}</b><span class="ch">${esc(p.channel)} · ${p.duration_string || ""}</span>` +
        `<div class="meta"><span class="pill">${p.segments} segs</span><span class="pill">${fmtNum(p.words)} từ</span>` +
        (p.has_rewrite ? `<span class="pill acc">rewrite ✓</span>` : "") +
        (p.scenes ? `<span class="pill ok">${p.scenes} cảnh · ${p.voice_chunks} voice</span>` : "") +
        `</div><div class="acts"><button class="open">MỞ →</button><button class="del">xoá</button></div>` +
        `<div class="acts"><button class="rerun" title="Extract lại metadata + transcript mới nhất cho video này">⟳ CHẠY LẠI</button>` +
        (p.scenes ? `<button class="clearan" title="Xoá kết quả phân tích (giữ extract + viết lại + board)">× XOÁ PHÂN TÍCH</button>` : "") +
        `</div></div>`;
      card.querySelector(".open").onclick = (e) => { e.stopPropagation(); openProject(p.video_id); };
      card.querySelector(".del").onclick = async (e) => {
        e.stopPropagation();
        if (!confirm(`Xoá project "${p.title}"?`)) return;
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const r = await fetch(API + "/api/projects/" + p.video_id, { method: "DELETE" });
          if (!r.ok) {
            const d = await r.json();
            throw new Error(d.detail || ("HTTP " + r.status));
          }
          if (state.data?.video_id === p.video_id) clearCurrentProject();
          toast("Đã xoá project");
          await loadProjects();
        } catch (err) { toast("Lỗi xoá project: " + err.message); }
        finally { btn.disabled = false; }
      };
      const rerunBtn = card.querySelector(".rerun");
      if (rerunBtn) rerunBtn.onclick = (e) => { e.stopPropagation(); rerunProject(p, rerunBtn); };
      const clearBtn = card.querySelector(".clearan");
      if (clearBtn) clearBtn.onclick = (e) => { e.stopPropagation(); clearAnalysis(p, clearBtn); };
      card.onclick = () => openProject(p.video_id);
      grid.appendChild(card);
    });
}
async function clearAnalysis(p, btn) {
  if (!confirm(`Xoá kết quả phân tích của "${p.title}"?\n(Giữ extract + viết lại + board Studio)`)) return;
  if (btn) btn.disabled = true;
  try {
    const r = await fetch(API + "/api/projects/" + p.video_id + "/clear-analysis", { method: "POST" });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
    if (state.data?.video_id === p.video_id) {
      anState.result = null;
      resetAnalyzeView();
      $("anToolbar").classList.add("hidden");
    }
    toast("Đã xoá phân tích — chạy Phân tích lại khi cần");
    log(`analysis cleared → project ${p.video_id}`, "ok");
    await loadProjects();
  } catch (err) { toast("Lỗi xoá phân tích: " + err.message); }
  finally { if (btn) btn.disabled = false; }
}
async function rerunProject(p, btn) {
  if (btn) btn.disabled = true;
  const old = btn ? btn.textContent : "";
  if (btn) btn.textContent = "◌ ĐANG CHẠY…";
  setStatus("run", "RUNNING");
  log(`RE-RUN → ${p.video_id}`, "inf");
  try {
    const res = await fetch(API + "/api/fetch", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://www.youtube.com/watch?v=" + p.video_id, lang: null }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || ("HTTP " + res.status));
    await fetch(API + "/api/projects/save", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_id: p.video_id, fetch: data }),
    });
    setStatus("ok", "DONE");
    toast(`Chạy lại xong — ${data.stats.segments} segs · ${data.stats.words} từ`);
    log(`RE-RUN done · ${data.stats.segments} segs · ${data.stats.words} words`, "ok");
    if (state.data?.video_id === p.video_id) {
      state.data = data;
      renderAll(data);
      renderCurProj();
    }
    await loadProjects();
  } catch (e) {
    setStatus("err", "ERROR");
    log("RE-RUN ERROR: " + e.message, "err");
    toast("Lỗi chạy lại: " + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = old; }
  }
}
async function openProject(video_id) {
  try {
    const r = await fetch(API + "/api/projects/" + video_id);
    const p = await r.json();
    if (!r.ok) throw new Error(p.detail || ("HTTP " + r.status));
    state.data = p.fetch;
    renderAll(p.fetch);
    // khôi phục rewrite
    aiState.result = p.rewrite || null;
    if (p.rewrite) {
      $("aiResult").value = p.rewrite.rewritten_text || "";
      renderMappingBox(p.rewrite.mapping || {});
    } else { $("aiResult").value = ""; $("mapBox").classList.add("hidden"); }
    // khôi phục analyze
    anState.result = p.analyze || null;
    if (p.analyze) { renderAnalyze(p.analyze); $("anToolbar").classList.remove("hidden"); }
    else { resetAnalyzeView(); }
    renderCurProj();
    setSteps(3); setStatus("ok", "OPENED");
    showView("workspace");
    log(`opened project ${video_id}`, "ok");
  } catch (e) { toast("Lỗi mở project: " + e.message); }
}
function clearCurrentProject() {
  state.data = null;
  aiState.result = null;
  anState.result = null; anState.srcText = "";
  $("aiResult").value = "";
  $("fullText").value = "";
  $("mapBox").innerHTML = ""; $("mapBox").classList.add("hidden");
  $("playerWrap").innerHTML = '<div class="player-empty">VIDEO PREVIEW</div>';
  resetAnalyzeView(); renderSegs(); refreshMapStatus(); renderCurProj();
  if (window.StudioBoard) window.StudioBoard.reset();
  setSteps(1); setStatus("", "IDLE");
  $("sbJob").textContent = "job: —";
  $("sbSeg").textContent = "segs: 0";
  $("sbLang").textContent = "cc: —";
  $("sbMsg").textContent = "Chưa mở project nào";
}
function renderCurProj() {
  const box = $("curProj");
  if (!state.data) { box.innerHTML = '<div class="empty-note">Chưa mở project nào.<br>Sang Projects để mở / tạo mới.</div>'; return; }
  box.innerHTML = `<div class="cur-card"><b>${esc(state.data.info?.title || state.data.video_id)}</b><small>${state.data.video_id} · ${state.data.stats?.segments || 0} segs</small></div>`;
}
function renderMappingBox(mp) {
  const rows = [
    ...Object.entries(mp.characters || {}).map(([o, n]) => ["NV", o, n]),
    ...Object.entries(mp.places || {}).map(([o, n]) => ["Địa danh", o, n]),
  ];
  if (!rows.length) { $("mapBox").classList.add("hidden"); return; }
  $("mapBox").innerHTML = "<b style='font-family:var(--mono);font-size:10px;color:var(--dim)'>BẢNG ĐỔI TÊN</b>" +
    rows.map(([k, o, n]) => `<div class="map-row"><span>${k}:</span><b>${esc(o)}</b><span>→</span><i>${esc(n)}</i></div>`).join("");
  $("mapBox").classList.remove("hidden");
}
$("newProjBtn").onclick = () => { $("urlInput").focus(); toast("Paste link YouTube vào thanh trên rồi RUN"); };
if ($("projFilter")) $("projFilter").addEventListener("change", (e) => { projCache.project = e.target.value; renderProjects(); });

// ── MAIN RUN ──
async function runExtract() {
  const url = $("urlInput").value.trim();
  if (!url) { toast("Paste link YouTube trước đã"); return; }
  const lang = $("langSelect").value || null;

  $("fetchBtn").disabled = true;
  $("fetchLabel").textContent = "◌ EXTRACTING…";
  setStatus("run", "RUNNING");
  setSteps(2);
  $("sbJob").textContent = "job: running…";
  $("sbMsg").textContent = "đang extract metadata + transcript…";
  log(`RUN → ${url} (lang=${lang || "auto"})`, "inf");

  try {
    const res = await fetch(API + "/api/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, lang }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || ("HTTP " + res.status));
    state.data = data;
    renderAll(data);
    renderCurProj();
    setStatus("ok", "DONE");
    setSteps(3);
    apiSaveProject({ fetch: data });
    showView("workspace");
    log(`DONE · ${data.stats.segments} segs · ${data.stats.words} words · cc=${data.transcript_meta.lang || "?"}`, "ok");
    $("sbMsg").textContent = `done · ${data.stats.segments} segs · ${data.stats.words} words`;
    if (data.transcript_error) { log("Transcript warning: " + data.transcript_error, "err"); toast("Lấy được info, nhưng transcript lỗi"); }
    else toast(`Xong — ${data.stats.segments} dòng transcript`);
  } catch (e) {
    console.error(e);
    setStatus("err", "ERROR");
    setSteps(1);
    $("sbMsg").textContent = "error: " + e.message;
    log("ERROR: " + e.message, "err");
    toast("Lỗi: " + e.message);
  } finally {
    $("fetchBtn").disabled = false;
    $("fetchLabel").innerHTML = "⟳ &nbsp;RUN EXTRACT";
  }
}
$("fetchBtn").onclick = runExtract;
$("urlInput").addEventListener("keydown", (e) => { if (e.key === "Enter") runExtract(); });
$("pasteBtn").onclick = async () => {
  try { $("urlInput").value = await navigator.clipboard.readText(); toast("Đã dán từ clipboard"); }
  catch { toast("Không đọc được clipboard — Ctrl+V thủ công nhé"); }
};
function renderAll(d) {
  const info = d.info;
  // player: embed iframe
  $("playerWrap").innerHTML = `<iframe src="${d.embed_url}" allowfullscreen allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"></iframe>`;
  $("vidBadge").textContent = d.video_id;
  $("stViews").textContent = fmtNum(info.view_count);
  $("stLikes").textContent = fmtNum(info.like_count);
  $("stDur").textContent = info.duration_string || fmtDur(info.duration);
  $("stWords").textContent = fmtNum(d.stats.words);
  $("fTitle").textContent = info.title || "—";
  $("fChannel").textContent = (info.channel || info.uploader || "—") + (info.view_count ? ` · ${fmtNum(info.view_count)} views` : "");
  $("fDate").textContent = fmtDate(info.upload_date) + (info.like_count ? ` · + ${fmtNum(info.like_count)}` : "");
  $("fTags").innerHTML = (info.tags || []).slice(0, 14).map((t) => `<span class="tag">#${esc(t)}</span>`).join("") || "—";
  $("fDesc").textContent = info.description || "—";
  $("fChapters").innerHTML = (info.chapters || []).length
    ? info.chapters.map((c) => `<div class="chap" data-s="${c.start}"><span>${fmtTs(c.start || 0)}</span><b>${esc(c.title || "")}</b></div>`).join("")
    : '<span style="color:var(--dim)">Không có chapters</span>';
  document.querySelectorAll(".chap").forEach((el) => {
    el.onclick = () => seekTo(parseFloat(el.dataset.s));
  });

  $("segCount").textContent = d.stats.segments + " segs";
  $("trLang").textContent = (d.transcript_meta.lang || "?") + (d.transcript_meta.is_generated ? " (auto)" : "");
  $("charCount").textContent = fmtNum(d.stats.chars) + " chars";
  $("wpmBadge").textContent = (d.stats.wpm || "—") + " wpm";
  $("fullText").value = d.full_text || (d.transcript_error ? ("[LỖI TRANSCRIPT] " + d.transcript_error) : "");
  $("sbJob").textContent = "job: " + d.video_id;
  $("sbSeg").textContent = "segs: " + d.stats.segments;
  $("sbLang").textContent = "cc: " + (d.transcript_meta.lang || "—");

  renderSegs();
  try { refreshMapStatus(); } catch {}
}

function groupedSegs(segs) {
  // gộp mỗi ~4 dòng thành 1 block để đọc nhanh
  const out = []; let buf = [], start = 0;
  segs.forEach((s, i) => {
    if (!buf.length) start = s.start;
    buf.push(s);
    if (buf.length === 4 || i === segs.length - 1) {
      out.push({ start, duration: s.start + s.duration - start, text: buf.map((b) => b.text).join(" ") });
      buf = [];
    }
  });
  return out;
}

function renderSegs() {
  const box = $("segList");
  const d = state.data;
  if (!d || !d.transcript.length) {
    box.innerHTML = `<div class="empty-note">${d?.transcript_error ? "! " + esc(d.transcript_error) : "Chưa có transcript."}</div>`;
    return;
  }
  let segs = d.transcript;
  if (state.grouped) segs = groupedSegs(segs);
  const q = state.filter.trim().toLowerCase();
  if (q) segs = segs.filter((s) => s.text.toLowerCase().includes(q));

  if (!segs.length) { box.innerHTML = '<div class="empty-note">Không khớp filter.</div>'; return; }
  const frag = document.createDocumentFragment();
  segs.slice(0, 2000).forEach((s) => {
    const div = document.createElement("div");
    div.className = "seg";
    div.dataset.s = s.start;
    let txt = esc(s.text);
    if (q) {
      const idx = s.text.toLowerCase().indexOf(q);
      if (idx >= 0) txt = esc(s.text.slice(0, idx)) + "<mark>" + esc(s.text.slice(idx, idx + q.length)) + "</mark>" + esc(s.text.slice(idx + q.length));
    }
    div.innerHTML = `<time>${fmtTs(s.start)}</time><span>${txt}</span>`;
    div.onclick = () => {
      document.querySelectorAll(".seg.active").forEach((x) => x.classList.remove("active"));
      div.classList.add("active");
      seekTo(s.start);
    };
    frag.appendChild(div);
  });
  box.innerHTML = "";
  box.appendChild(frag);
  if (segs.length >= 2000) {
    const n = document.createElement("div");
    n.className = "empty-note"; n.textContent = `…hiển thị 2000/${d.transcript.length} dòng (dùng filter để thu hẹp)`;
    box.appendChild(n);
  }
}

let playerT = null;
function seekTo(sec) {
  const d = state.data;
  if (!d) return;
  $("playerWrap").innerHTML = `<iframe src="${d.embed_url}?autoplay=1&start=${Math.floor(sec)}" allowfullscreen allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"></iframe>`;
  log(`seek → ${fmtTs(sec)}`, "inf");
  // highlight seg gần nhất
  const segs = [...document.querySelectorAll(".seg")];
  let best = null, bd = 1e9;
  segs.forEach((el) => {
    const dd = Math.abs(parseFloat(el.dataset.s) - sec);
    if (dd < bd) { bd = dd; best = el; }
  });
  if (best && $("autoScroll").checked) {
    document.querySelectorAll(".seg.active").forEach((x) => x.classList.remove("active"));
    best.classList.add("active");
    best.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

$("searchInput").addEventListener("input", (e) => { state.filter = e.target.value; renderSegs(); });
$("groupMode").addEventListener("change", (e) => { state.grouped = e.target.checked; renderSegs(); });

// ── export / copy ──
function download(name, content, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function copyText(t, msg) {
  try { await navigator.clipboard.writeText(t); toast(msg); }
  catch { $("fullText").select(); document.execCommand("copy"); toast(msg); }
}
$("copyFullBtn").onclick = () => {
  if (!state.data?.full_text) return toast("Chưa có gì để copy");
  copyText(state.data.full_text, `Đã copy ${state.data.stats.words} từ`);
  log(`copied full text (${state.data.stats.chars} chars)`, "ok");
};
$("copyTsBtn").onclick = () => {
  if (!state.data) return toast("Chưa có transcript");
  const t = state.data.transcript.map((s) => `[${fmtTs(s.start)}] ${s.text}`).join("\n");
  copyText(t, "Đã copy transcript kèm timestamp");
};
$("dlTxtBtn").onclick = () => {
  if (!state.data) return toast("Chưa có dữ liệu");
  download(`${state.data.video_id}_full.txt`, state.data.full_text);
};
$("dlSrtBtn").onclick = () => {
  if (!state.data) return toast("Chưa có dữ liệu");
  download(`${state.data.video_id}.srt`, state.data.srt);
};
$("dlJsonBtn").onclick = () => {
  if (!state.data) return toast("Chưa có dữ liệu");
  download(`${state.data.video_id}.json`, JSON.stringify(state.data, null, 2), "application/json");
};
$("clearLog").onclick = () => { $("logBox").innerHTML = ""; };

// ── tabs FULL / AI ──
document.querySelectorAll(".tab").forEach((t) => {
  t.onclick = () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
    t.classList.add("active");
    document.querySelectorAll(".tabpage").forEach((p) => p.classList.add("hidden"));
    const map = { full: "tabFull", ai: "tabAi", an: "tabAn" };
    if (map[t.dataset.tab]) $(map[t.dataset.tab]).classList.remove("hidden");
  };
});

// ── Cấu hình chung (trang ⚙ Cấu hình -> /api/settings -> SQLite) ──
const settingsCache = { gemini_api_key: "", text_model: "", image_model: "", studio_engine: "gemini", transcript_lang: "" };
async function refreshSettings(silent) {
  try {
    const r = await fetch(API + "/api/settings");
    Object.assign(settingsCache, await r.json());
  } catch (e) { if (!silent) toast("Không tải được cấu hình: " + e.message); }
  if ($("langSelect") && settingsCache.transcript_lang !== undefined && !refreshSettings._touched) {
    $("langSelect").value = settingsCache.transcript_lang || "";
  }
  if ($("aiCfgTxt")) {
    $("aiCfgTxt").textContent = settingsCache.gemini_api_key
      ? ("đã có key · model " + (settingsCache.text_model || "auto"))
      : "chưa có API key";
  }
  return settingsCache;
}
if ($("langSelect")) $("langSelect").addEventListener("change", () => { refreshSettings._touched = true; });

// ── AI rewrite (Gemini) ──
const aiState = { result: null };

$("runAiBtn").onclick = async () => {
  if (!state.data?.full_text && !state.data?.transcript?.length) return toast("RUN EXTRACT video trước đã");
  if (!settingsCache.gemini_api_key) return toast("Chưa có API key — vào ⚙ Cấu hình để nhập");
  const btn = $("runAiBtn");
  btn.disabled = true; btn.textContent = "◌ ĐANG VIẾT…";
  $("aiProg").classList.remove("hidden");
  $("mapBox").classList.add("hidden"); $("mapBox").innerHTML = "";
  setStatus("run", "AI WRITING");
  const mode = $("aiMode").value;
  log(`AI rewrite → mode=${mode} tone=${$("aiTone").value} lang=${$("aiLang").value}`, "inf");
  try {
    const res = await fetch(API + "/api/rewrite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: state.data.full_text,
        segments: state.data.transcript,
        mode, tone: $("aiTone").value, out_lang: $("aiLang").value,
        model: null, api_key: null, // lấy key + model mặc định từ trang Cấu hình
      }),
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.detail || ("HTTP " + res.status));
    aiState.result = d;
    $("aiResult").value = d.rewritten_text;
    renderMappingBox(d.mapping || {});
    apiSaveProject({ rewrite: d });
    setStatus("ok", "AI DONE");
    log(`AI done · model=${d.model_used} · ${d.stats.chunks} chunks · ${d.stats.in_words}→${d.stats.out_words} từ`, "ok");
    logLlmCalls(d);
    $("sbMsg").textContent = `rewrite done · ${d.stats.chunks} chunks · ${d.model_used}`;
    toast(`Xong — ${d.stats.out_words} từ (${d.model_used})`);
  } catch (e) {
    setStatus("err", "AI ERROR");
    log("AI ERROR: " + e.message, "err");
    toast("Lỗi: " + e.message);
  } finally {
    btn.disabled = false; btn.textContent = "▸ CHẠY VIẾT LẠI";
    $("aiProg").classList.add("hidden");
  }
};
function logLlmCalls(d) {
  (d.llm_calls || []).forEach((c) => {
    log(`↳ Gemini #${c.seq} ${c.step} · ${c.model || "?"} · ${c.seconds}s · ${c.in_chars}→${c.out_chars}ch${c.ok ? "" : " · FAIL: " + (c.error || "")}`, c.ok ? "inf" : "err");
  });
  if (d.llm_calls?.length) log(`LLM tổng: ${d.llm_calls.length} calls · ${d.llm_total_seconds}s`, "ok");
}
$("copyAiBtn").onclick = () => {
  if (!aiState.result) return toast("Chưa có bản viết lại");
  copyText(aiState.result.rewritten_text, `Đã copy bản viết lại (${aiState.result.stats.out_words} từ)`);
};
$("dlAiBtn").onclick = () => {
  if (!aiState.result) return toast("Chưa có bản viết lại");
  const d = aiState.result;
  const head = `MODE: ${d.mode} | TONE: ${d.tone} | MODEL: ${d.model_used}\n` +
    `BẢNG ĐỔI TÊN: ${JSON.stringify(d.mapping)}\n${"=".repeat(40)}\n\n`;
  download(`${state.data?.video_id || "video"}_rewrite.txt`, head + d.rewritten_text);
};

// ── Lưu chốt bảng đổi tên ──
function currentMapping() {
  return aiState.result?.mapping?.characters || aiState.result?.mapping?.places
    ? aiState.result.mapping : null;
}
async function refreshMapStatus() {
  const el = $("mapStatus");
  const vid = state.data?.video_id;
  if (!vid) { el.className = "map-status"; el.textContent = "Bảng đổi tên: chưa có video."; return; }
  try {
    const r = await fetch(API + "/api/mapping/" + vid);
    if (r.ok) {
      const d = await r.json();
      const n = Object.keys(d.mapping?.characters || {}).length + Object.keys(d.mapping?.places || {}).length;
      el.className = "map-status saved";
      el.textContent = `Bảng đổi tên: ĐÃ LƯU (${n} tên) — phân tích sẽ dùng bảng này.`;
      return;
    }
  } catch {}
  el.className = "map-status";
  el.textContent = "Bảng đổi tên: chưa lưu — sang tab VIẾT LẠI AI → ■ LƯU BẢNG sau khi chốt.";
}
$("saveMapBtn").onclick = async () => {
  const mp = currentMapping();
  if (!state.data?.video_id) return toast("RUN EXTRACT video trước đã");
  if (!mp) return toast("Chưa có bảng đổi tên (chạy VIẾT LẠI chế độ Phim trước)");
  try {
    const r = await fetch(API + "/api/mapping", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_id: state.data.video_id, mapping: mp }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
    toast(`Đã lưu bảng (${d.stats.characters} NV + ${d.stats.places} địa danh)`);
    log(`mapping saved · ${d.stats.characters} chars + ${d.stats.places} places`, "ok");
    refreshMapStatus();
  } catch (e) { toast("Lỗi lưu bảng: " + e.message); }
};

// ── Phân tích kịch bản ──
const anState = { result: null, srcText: "" };
const newEntityId = (prefix) => window.crypto?.randomUUID?.() || ((prefix || "ent") + "_" + Date.now() + "_" + Math.random().toString(36).slice(2));
const newCharacterId = () => newEntityId("char");
const entityNameKey = (name) => (name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi");
const characterNameKey = entityNameKey;
const ENTITY_LISTS = { character: "characters", place: "places", object: "objects" };
const ENTITY_LABELS = { character: "nhân vật", place: "bối cảnh", object: "vật phẩm" };
function ensureEntityIds(analysis) {
  for (const list of Object.values(ENTITY_LISTS)) {
    (analysis?.entities?.[list] || []).forEach((e) => { if (!e.entity_id) e.entity_id = newEntityId(list); });
  }
}
function ensureCharacterIds(analysis) { ensureEntityIds(analysis); }
function findEntity(kind, ref, analysis = anState.result) {
  const list = ENTITY_LISTS[kind];
  if (!list) return null;
  const items = analysis?.entities?.[list] || [];
  if (ref.entity_id) return items.find((e) => e.entity_id === ref.entity_id) || null;
  const matches = items.filter((e) => entityNameKey(e.name) === entityNameKey(ref.name));
  return matches.length === 1 ? matches[0] : null;
}
function findCharacter(ref, analysis = anState.result) { return findEntity("character", ref, analysis); }
function linkSceneEntities(analysis) {
  for (const scene of (analysis.scenes || [])) {
    for (const cast of (scene.cast || [])) {
      if (!ENTITY_LISTS[cast.kind]) continue;
      const entity = findEntity(cast.kind, cast, analysis);
      if (entity) cast.entity_id = entity.entity_id;
    }
  }
}
function linkSceneCharacters(analysis) { linkSceneEntities(analysis); }
function preserveEntityImages(analysis, previous) {
  for (const [kind, list] of Object.entries(ENTITY_LISTS)) {
    const items = analysis.entities?.[list] || [];
    for (const e of items) {
      if (items.filter((x) => entityNameKey(x.name) === entityNameKey(e.name)).length !== 1) continue;
      const old = findEntity(kind, { name: e.name }, previous);
      if (!old) continue;
      e.entity_id = old.entity_id || newEntityId(list);
      if (old.image) { e.image = old.image; e.image_meta = old.image_meta; }
    }
  }
}
function preserveCharacterImages(analysis, previous) { preserveEntityImages(analysis, previous); }
let entityImageSaving = false;
async function saveEntityImage(target, image, imageMeta) {
  const kind = target.kind;
  const list = ENTITY_LISTS[kind];
  const label = ENTITY_LABELS[kind] || "đối tượng";
  if (!list) throw new Error("Nối card mô tả nhân vật / bối cảnh / vật phẩm vào Gen để lưu ảnh");
  const videoId = state.data?.video_id;
  if (!videoId || target.video_id !== videoId) throw new Error("Mở đúng project của ảnh này trước khi lưu");
  if (!image) throw new Error("Chưa có ảnh để lưu");
  if (entityImageSaving) throw new Error("Đang lưu ảnh khác — đợi lưu xong rồi thử lại");
  const original = anState.result;
  const analysis = JSON.parse(JSON.stringify(original || {
    entities: { narrator: null, characters: [], places: [], objects: [] },
    scenes: [], voice_chunks: [], stats: { characters: 0, places: 0, objects: 0, scenes: 0, voice_chunks: 0, est_total_min: 0 },
  }));
  analysis.entities ||= {};
  analysis.entities[list] ||= [];
  ensureEntityIds(analysis);
  let entity = findEntity(kind, target, analysis);
  if (!entity) {
    if (target.entity_id) throw new Error(`${label} nguồn không còn trong phân tích. Thêm lại card mô tả rồi gen lại`);
    if (!target.name?.trim()) throw new Error(`Nhập tên ${label} trước khi lưu ảnh`);
    if (analysis.entities[list].some((e) => entityNameKey(e.name) === entityNameKey(target.name))) {
      throw new Error(`Có nhiều ${label} trùng tên. Dùng card kéo từ danh sách để lưu đúng đối tượng`);
    }
    entity = { ...target.character, name: target.name.trim(), entity_id: newEntityId(list) };
    analysis.entities[list].push(entity);
  }
  entity.image = image;
  entity.image_meta = { ...imageMeta, saved_at: new Date().toISOString() };
  analysis.stats ||= {};
  analysis.stats[list] = analysis.entities[list].length;
  linkSceneEntities(analysis);
  entityImageSaving = true;
  try {
    const r = await fetch(API + "/api/projects/save", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_id: videoId, analyze: analysis }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
    if (state.data?.video_id === videoId && anState.result === original) {
      anState.result = analysis;
      renderAnalyze(analysis);
      $("anToolbar").classList.remove("hidden");
    }
    return entity;
  } finally { entityImageSaving = false; }
}
async function saveCharacterImage(target, image, imageMeta) {
  if (target.kind && target.kind !== "character") throw new Error("Nối card mô tả nhân vật vào Gen để lưu ảnh vào nhân vật");
  return saveEntityImage({ ...target, kind: "character" }, image, imageMeta);
}
function preserveSceneImages(analysis, previous) {
  const olds = previous?.scenes || [];
  if (!olds.length) return;
  for (const s of (analysis.scenes || [])) {
    if (s.image) continue;
    let old = olds.find((o) => o.image && o.voice_range && o.voice_range === s.voice_range);
    if (!old) {
      const ids = new Set(s.voice_ids || []);
      if (!ids.size) continue;
      let best = null, bestScore = 0;
      for (const o of olds) {
        if (!o.image || !(o.voice_ids || []).length) continue;
        const inter = (o.voice_ids || []).filter((v) => ids.has(v)).length;
        const union = new Set([...(o.voice_ids || []), ...ids]).size;
        const score = union ? inter / union : 0;
        if (score > bestScore) { bestScore = score; best = o; }
      }
      if (bestScore < 0.5) continue;
      old = best;
    }
    s.image = old.image; s.image_meta = old.image_meta;
  }
}
let sceneImageSaving = false;
async function saveSceneImage(target, image, imageMeta) {
  const videoId = state.data?.video_id;
  if (!videoId || target.video_id !== videoId) throw new Error("Mở đúng project của ảnh này trước khi lưu");
  const idx = parseInt(target.scene_index, 10);
  if (!Number.isFinite(idx)) throw new Error("Chọn phân cảnh trên card Gen trước khi lưu");
  if (!image) throw new Error("Chưa có ảnh để lưu");
  if (sceneImageSaving) throw new Error("Đang lưu ảnh cảnh khác — đợi lưu xong rồi thử lại");
  const original = anState.result;
  if (!original) throw new Error("Chạy PHÂN TÍCH trước khi lưu ảnh cảnh");
  const analysis = JSON.parse(JSON.stringify(original));
  const scene = (analysis.scenes || []).find((s) => s.index === idx);
  if (!scene) throw new Error(`Phân cảnh ${idx} không còn trong phân tích. Chạy lại PHÂN TÍCH rồi dựng lại`);
  scene.image = image;
  scene.image_meta = { ...imageMeta, saved_at: new Date().toISOString() };
  sceneImageSaving = true;
  try {
    const r = await fetch(API + "/api/projects/save", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_id: videoId, analyze: analysis }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
    if (state.data?.video_id === videoId && anState.result === original) {
      anState.result = analysis;
      renderAnalyze(analysis);
      $("anToolbar").classList.remove("hidden");
      if (window.StudioBoard && window.StudioBoard.refreshLists) window.StudioBoard.refreshLists();
    }
    return scene;
  } finally { sceneImageSaving = false; }
}
$("runAnBtn").onclick = async () => {
  const src = $("anSrc").value;
  const txt = src === "rewrite" ? aiState.result?.rewritten_text : state.data?.full_text;
  if (!txt) return toast(src === "rewrite" ? "Chưa có bản viết lại — chạy tab VIẾT LẠI AI trước" : "RUN EXTRACT video trước đã");
  if (!settingsCache.gemini_api_key) return toast("Chưa có API key — vào ⚙ Cấu hình để nhập");
  const btn = $("runAnBtn");
  const videoId = state.data?.video_id;
  btn.disabled = true; btn.textContent = "◌ ĐANG PHÂN TÍCH…";
  $("anProg").classList.remove("hidden");
  setStatus("run", "ANALYZING");
  log(`analyze → src=${src} (${txt.length} chars)`, "inf");
  try {
    let mapping = $("anMap").value === "none" ? null : currentMapping();
    const res = await fetch(API + "/api/analyze", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: txt, mapping,
        video_id: $("anMap").value === "none" ? null : state.data?.video_id,
        model: null, api_key: null, // lấy key + model mặc định từ trang Cấu hình
      }),
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.detail || ("HTTP " + res.status));
    if (state.data?.video_id !== videoId) return;
    preserveEntityImages(d, anState.result);
    preserveSceneImages(d, anState.result);
    anState.result = d; anState.srcText = txt;
    renderAnalyze(d);
    apiSaveProject({ analyze: d });
    $("anToolbar").classList.remove("hidden");
    setStatus("ok", "ANALYZED");
    const s = d.stats;
    log(`analyzed · ${s.characters} NV · ${s.places} nơi · ${s.objects} vật · ${s.scenes} cảnh · ${s.voice_chunks} voice (~${s.est_total_min} phút)`, "ok");
    logLlmCalls(d);
    toast(`Xong — ${s.scenes} phân cảnh, ${s.voice_chunks} đoạn voice`);
    refreshMapStatus();
  } catch (e) {
    setStatus("err", "ANALYZE ERROR");
    log("ANALYZE ERROR: " + e.message, "err");
    toast("Lỗi: " + e.message);
  } finally {
    btn.disabled = false; btn.textContent = "⌕ PHÂN TÍCH KỊCH BẢN";
    $("anProg").classList.add("hidden");
  }
};

const ENT_ICONS = { character: "●", place: "▲", object: "◆", narrator: "◇" };
function entCard(e, kind, role) {
  const icon = ENT_ICONS[kind] || "•";
  const img = e.image
    ? `<img class="entity-image" src="${esc(e.image)}" alt="Ảnh đã lưu của ${esc(e.name || "đối tượng")}" loading="lazy" />`
    : `<div class="entity-image empty" title="Chưa có ảnh — gen trong Studio rồi bấm nút LƯU trên card Gen">${icon}</div>`;
  const lines = [];
  if (e.title) lines.push(`<p><span>Danh xưng:</span> ${esc(e.title)}</p>`);
  if (e.gender && e.gender.toLowerCase() !== "không rõ") lines.push(`<p><span>Giới tính:</span> ${esc(e.gender)}</p>`);
  if (e.age && e.age.toLowerCase() !== "không rõ") lines.push(`<p><span>Độ tuổi:</span> ${esc(e.age)}</p>`);
  if (e.appearance) lines.push(`<p><span>Ngoại hình${e.appearance_generated ? " (tự tạo)" : ""}:</span> ${esc(e.appearance)}</p>`);
  if (e.personality) lines.push(`<p><span>Tính cách:</span> ${esc(e.personality)}</p>`);
  if (e.description) lines.push(`<p>${esc(e.description)}</p>`);
  const note = e.image ? `<p class="entity-image-note">Ảnh đã lưu · dùng lại trong Studio hoặc các bước tiếp theo.</p>` : "";
  const libBtn = ["character", "place", "object"].includes(kind)
    ? `<button class="lib-btn" data-libpick="${esc(kind)}" data-eid="${esc(e.entity_id || "")}" data-ename="${esc(e.name || "")}" title="Chọn ảnh cũ trong library cho đối tượng này">▣ LIBRARY</button>` : "";
  return `<div class="ent-card" data-ent="${esc(kind || "")}"><div class="ent-top">${img}<div class="ent-id"><b>${esc(e.name || "?")}</b><span class="role">${role}</span></div></div><div class="ent-detail hidden">${note}${lines.join("") || '<p class="entity-image-note">Chưa có mô tả chi tiết.</p>'}</div>${libBtn}</div>`;
}
function entityGrid(cards) {
  if (!cards.length) return '<div class="empty-note">Chưa có đối tượng nào trong nhóm này.</div>';
  return `<div class="entity-grid">${cards.join("")}</div>`;
}
// sub-tabs kết quả phân tích (delegation 1 lần — sống sót khi chuyển tab)
let anSec = "char";
document.querySelectorAll(".subtab").forEach((t) => {
  t.onclick = () => { anSec = t.dataset.sec; showAnSec(); };
});
function showAnSec() {
  document.querySelectorAll(".subtab").forEach((x) => x.classList.toggle("active", x.dataset.sec === anSec));
  const box = $("anResult");
  if (!anState.result || !anState.html) return;
  box.innerHTML = anState.html[anSec] || "";
  box.scrollTop = 0;
}
async function pickLibraryForEntity(kind, entityId, name, btn) {
  if (!window.MediaLibrary || !window.MediaLibrary.pick) return toast("Tải lại trang để dùng library picker");
  const url = await window.MediaLibrary.pick();
  if (!url) return;
  if (btn) btn.disabled = true;
  try {
    await saveEntityImage(
      { video_id: state.data?.video_id || null, kind, name, entity_id: entityId || "" },
      url, { from: "library" });
    toast(`Đã gán ảnh library cho "${name}"`);
    const keep = anSec; // saveEntityImage đã render lại — giữ nguyên tab đang xem
    renderAnalyze(anState.result);
    anSec = keep; showAnSec();
    if (window.StudioBoard && window.StudioBoard.refreshLists) window.StudioBoard.refreshLists();
  } catch (e) { toast("Lỗi gán ảnh: " + e.message); }
  finally { if (btn) btn.disabled = false; }
}
$("anResult").addEventListener("click", (ev) => {
  if (!anState.result) return;
  const lb = ev.target.closest("[data-libpick]");
  if (lb) {
    pickLibraryForEntity(lb.dataset.libpick, lb.dataset.eid, lb.dataset.ename, lb);
    return;
  }
  const bs = ev.target.closest("[data-build-scene]");
  if (bs) {
    const idx = parseInt(bs.dataset.buildScene, 10);
    showView("studio");
    if (window.StudioBoard && window.StudioBoard.buildScene) window.StudioBoard.buildScene(idx);
    else toast("Studio chưa sẵn sàng — tải lại trang");
    return;
  }
  const card = ev.target.closest("[data-ent]");
  if (card && !ev.target.closest("button")) {
    const detail = card.querySelector(".ent-detail");
    if (detail) { detail.classList.toggle("hidden"); card.classList.toggle("open"); }
    return;
  }
  const ip = ev.target.closest("[data-ip]");
  if (ip) {
    const s = anState.result.scenes[parseInt(ip.dataset.ip, 10) - 1];
    if (s) copyText(s.image_prompt, `Đã copy prompt ảnh cảnh ${s.index}`);
    return;
  }
  const vr = ev.target.closest(".voice-row");
  if (vr) {
    const v = anState.result.voice_chunks[parseInt(vr.dataset.v, 10) - 1];
    if (v) copyText(v.text, `Đã copy voice #${v.index}`);
  }
});
const CAST_ICONS = { character: "●", place: "▲", object: "◆", narrator: "◇", unknown: "?" };
function sceneCast(s) {
  const cast = (s.cast && s.cast.length ? s.cast
    : (s.entities || []).map((n) => ({ name: n, kind: "unknown" }))); // project cũ chưa có cast
  if (!cast.length) return "";
  return `<div class="cast-block"><div class="cb-t">● TRONG CẢNH (${cast.length})</div>` +
    cast.map((c) => {
      const entity = findEntity(c.kind, c);
      const image = entity?.image ? `<img class="cast-image" src="${esc(entity.image)}" alt="${esc(c.name)}" loading="lazy" />` : "";
      const extra = [c.title, c.gender, c.age, c.appearance, c.personality].filter((x) => x && x.toLowerCase() !== "không rõ").join(" · ");
      return `<div class="cast-line">${image}<span>${CAST_ICONS[c.kind] || "•"} <b>${esc(c.name || "?")}</b>` +
        (extra ? ` <span class="ct">(${esc(extra)})</span>` : "") + `</span>` +
        (c.description ? `<p>${esc(c.description)}</p>` : "") + `</div>`;
    }).join("") + `</div>`;
}
function mdCast(s) {
  const cast = (s.cast && s.cast.length ? s.cast
    : (s.entities || []).map((n) => ({ name: n, kind: "unknown" })));
  if (!cast.length) return "";
  return `**Trong cảnh:** ${cast.map((c) => `${CAST_ICONS[c.kind] || ""} ${c.name}`).join(" · ")}\n\n`;
}
function voiceTextById(id) {
  const vc = anState.result?.voice_chunks || [];
  const f = vc.find((x) => x.index === id);
  return f ? f.text : "";
}
function voiceListHtml(s) {
  const ids = s.voice_ids || [];
  if (!ids.length) return "";
  return `<div class="voice-block"><div class="cb-t">○ VOICE TRONG CẢNH (${ids.length} đoạn)</div>` +
    ids.map((id) => `<div class="voice-line"><span>#${id}</span>${esc(voiceTextById(id))}</div>`).join("") + `</div>`;
}
function mdVoices(s) {
  const ids = s.voice_ids || [];
  if (!ids.length) return "";
  return `**Voice trong cảnh:**\n${ids.map((id) => `[#${id}] ${voiceTextById(id)}`).join("\n")}\n\n`;
}
function renderAnalyze(d) {
  ensureEntityIds(d);
  linkSceneEntities(d);
  const ent = d.entities || {};
  const charCards = [];
  if (ent.narrator) charCards.push(entCard({ name: ent.narrator.title || "Người kể chuyện", description: ent.narrator.description }, "narrator", "người kể"));
  (ent.characters || []).forEach((c) => { charCards.push(entCard(c, "character", `nhân vật${c.image ? " · đã có ảnh" : ""}`)); });
  const placeCards = (ent.places || []).map((p) => entCard(p, "place", "địa điểm"));
  const objCards = (ent.objects || []).map((o) => entCard(o, "object", "vật phẩm"));
  const heChar = entityGrid(charCards);
  const hePlace = entityGrid(placeCards);
  const heObj = entityGrid(objCards);
  let hs = "";
  (d.scenes || []).forEach((s) => {
    hs += `<div class="scene-card"><div class="sh"><b>CẢNH ${s.index}</b><span>○ voice #${s.voice_range || (s.voice_ids || []).join(",")} · ~${s.est_seconds}s · ${(s.entities || []).map(esc).join(", ")}</span></div>` +
      (s.image ? `<img class="scene-image" src="${esc(s.image)}" alt="Ảnh đã lưu của cảnh ${s.index}" loading="lazy" />` : "") +
      `<div class="dlg">${esc(s.dialogue)}</div>` +
      voiceListHtml(s) +
      (s.summary ? `<div class="sum">▸ ${esc(s.summary)}</div>` : "") +
      (s.interaction ? `<div class="sum">▸ ${esc(s.interaction)}</div>` : "") +
      (s.layout ? `<div class="sum">BỐ CỤC: ${esc(s.layout)}</div>` : "") +
      sceneCast(s) +
      (s.visual_vi ? `<div class="vis">◈ ${esc(s.visual_vi)}</div>` : "") +
      (s.image_prompt ? `<div class="ip">${esc(s.image_prompt)}</div>` : "") +
      `<div class="rowbtn"><button data-ip="${s.index}">⧉ COPY PROMPT ẢNH</button><button data-build-scene="${s.index}" title="Sang Studio và tự nối các thành phần có ảnh">▣ DỰNG CẢNH</button></div></div>`;
  });
  let hv = "";
  (d.voice_chunks || []).forEach((v) => {
    hv += `<div class="voice-row" data-v="${v.index}"><span class="vi">#${v.index}</span><span>${esc(v.text)}</span><small>${v.chars}ch · ~${v.est_seconds}s</small></div>`;
  });
  anState.html = { char: heChar, place: hePlace, obj: heObj, sc: hs, vc: hv };
  $("cChar").textContent = charCards.length;
  $("cPlace").textContent = placeCards.length;
  $("cObj").textContent = objCards.length;
  $("cSc").textContent = (d.scenes || []).length;
  $("cVc").textContent = (d.voice_chunks || []).length;
  anSec = "char";
  showAnSec();
}
function resetAnalyzeView() {
  anState.html = null;
  if ($("cChar")) $("cChar").textContent = "0";
  if ($("cPlace")) $("cPlace").textContent = "0";
  if ($("cObj")) $("cObj").textContent = "0";
  $("cSc").textContent = "0"; $("cVc").textContent = "0";
  anSec = "char";
  document.querySelectorAll(".subtab").forEach((x) => x.classList.toggle("active", x.dataset.sec === "char"));
  $("anResult").innerHTML = '<div class="empty-note">Kết quả phân tích hiện ở đây theo từng tab:<br>● nhân vật · ▲ địa điểm · ◆ vật phẩm · ▣ phân cảnh · ○ voice.</div>';
  $("anToolbar").classList.add("hidden");
}
$("dlAnJsonBtn").onclick = () => {
  if (!anState.result) return toast("Chưa có kết quả phân tích");
  download(`${state.data?.video_id || "video"}_analyze.json`, JSON.stringify(anState.result, null, 2), "application/json");
};
$("saveAnBtn").onclick = async () => {
  if (!anState.result) return toast("Chưa có kết quả phân tích");
  if (!state.data?.video_id) return toast("Thiếu project để lưu cùng");
  const btn = $("saveAnBtn");
  btn.disabled = true; btn.textContent = "◌ ĐANG LƯU…";
  try {
    const r = await fetch(API + "/api/projects/save", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_id: state.data.video_id, analyze: anState.result }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
    const s = anState.result.stats;
    toast(`Đã lưu phân tích (${s.scenes} cảnh · ${s.voice_chunks} voice)`);
    log(`analysis saved → project ${state.data.video_id}`, "ok");
  } catch (e) { toast("Lỗi lưu: " + e.message); }
  finally { btn.disabled = false; btn.textContent = "■ LƯU PHÂN TÍCH"; }
};
$("dlFullBtn").onclick = () => {
  if (!anState.result) return toast("Chưa có kết quả phân tích");
  const d = anState.result, s = d.stats;
  const title = state.data?.info?.title || state.data?.video_id || "video";
  let md = `# PHÂN TÍCH KỊCH BẢN — ${title}\n\n` +
    `- Video: ${state.data?.video_id || ""} · Model: ${d.model_used}\n` +
    `- Nhân vật: ${s.characters} · Địa điểm: ${s.places} · Vật thể: ${s.objects}\n` +
    `- Phân cảnh: ${s.scenes} · Đoạn voice: ${s.voice_chunks} (~${s.est_total_min} phút)\n\n`;
  md += `## 1. NHÂN VẬT · ĐỊA ĐIỂM · VẬT THỂ\n\n`;
  const ent = d.entities || {};
  const entMd = (e, role) => {
    let t = `### ${role}: ${e.name || "?"}\n`;
    if (e.title) t += `- Danh xưng: ${e.title}\n`;
    if (e.gender) t += `- Giới tính: ${e.gender}\n`;
    if (e.age) t += `- Độ tuổi: ${e.age}\n`;
    if (e.appearance) t += `- Ngoại hình: ${e.appearance}\n`;
    if (e.personality) t += `- Tính cách: ${e.personality}\n`;
    if (e.description) t += `- Mô tả: ${e.description}\n`;
    return t + "\n";
  };
  if (ent.narrator) md += entMd({ name: ent.narrator.title || "Người kể chuyện", description: ent.narrator.description }, "◇ Người kể");
  (ent.characters || []).forEach((c) => { md += entMd(c, "● Nhân vật"); });
  (ent.places || []).forEach((p) => { md += entMd(p, "▲ Địa điểm"); });
  (ent.objects || []).forEach((o) => { md += entMd(o, "◆ Vật thể"); });
  md += `## 2. PHÂN CẢNH (${s.scenes})\n\n`;
  (d.scenes || []).forEach((sc) => {
    md += `### CẢNH ${sc.index} (~${sc.est_seconds}s · voice #${sc.voice_range || (sc.voice_ids || []).join(",")})\n` +
      `**Thoại:** ${sc.dialogue}\n\n${mdVoices(sc)}**Tóm tắt:** ${sc.summary}\n\n**Tương tác:** ${sc.interaction}\n\n` +
      (sc.layout ? `**Bố cục:** ${sc.layout}\n\n` : "") + `${mdCast(sc)}` +
      `**Khung hình:** ${sc.visual_vi}\n\n**Image prompt:**\n\`\`\`\n${sc.image_prompt}\n\`\`\`\n\n---\n\n`;
  });
  md += `## 3. ĐOẠN VOICE (${s.voice_chunks})\n\n`;
  (d.voice_chunks || []).forEach((v) => { md += `[#${v.index} · ~${v.est_seconds}s]\n${v.text}\n\n`; });
  download(`${state.data?.video_id || "video"}_full-report.md`, md);
};
$("dlSceneBtn").onclick = () => {
  if (!anState.result) return toast("Chưa có kết quả phân tích");
  let md = `# PHÂN CẢNH — ${state.data?.info?.title || ""}\n\n`;
  anState.result.scenes.forEach((s) => {
    md += `## CẢNH ${s.index} (~${s.est_seconds}s · voice #${s.voice_range || (s.voice_ids || []).join(",")})\n**Thoại:** ${s.dialogue}\n\n${mdVoices(s)}**Tóm tắt:** ${s.summary}\n\n**Tương tác:** ${s.interaction}\n\n` +
      (s.layout ? `**Bố cục:** ${s.layout}\n\n` : "") + `${mdCast(s)}**Khung hình:** ${s.visual_vi}\n\n**Image prompt:**\n\`\`\`\n${s.image_prompt}\n\`\`\`\n\n---\n\n`;
  });
  download(`${state.data?.video_id || "video"}_scenes.md`, md);
};
$("dlVoiceBtn").onclick = () => {
  if (!anState.result) return toast("Chưa có kết quả phân tích");
  const txt = anState.result.voice_chunks.map((v) => `[#${v.index} · ~${v.est_seconds}s]\n${v.text}`).join("\n\n");
  download(`${state.data?.video_id || "video"}_voice.txt`, txt);
};

log("YT Inspector ready. Paste link → RUN EXTRACT.", "ok");
renderCurProj();
showView("projects");
refreshSettings(true);

// chia sẻ cho studio.js / settings.js (board node tạo hình + trang cấu hình)
window.YT = { state, anState, aiState, apiSaveProject, toast, log, esc, setStatus, settings: settingsCache, refreshSettings,
  ensureCharacterIds, ensureEntityIds, findCharacter, findEntity, saveCharacterImage, saveEntityImage, saveSceneImage, get API() { return API; } };
