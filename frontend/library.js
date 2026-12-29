/* ═══ MEDIA LIBRARY — quản lý ảnh Studio (file backend/data/studio) ═══ */
(function () {
  const $ = (id) => document.getElementById(id);
  const api = () => (window.YT && YT.API !== undefined ? YT.API : (location.port === "5173" ? "http://127.0.0.1:8123" : ""));
  const toast = (m) => (window.YT && YT.toast ? YT.toast(m) : alert(m));
  const esc = (s) => (window.YT && YT.esc ? YT.esc(s) : String(s || ""));

  const lib = { items: [], q: "", project: "" };

  function fmtSize(b) {
    if (b == null) return "—";
    if (b >= 1048576) return (b / 1048576).toFixed(1) + " MB";
    if (b >= 1024) return (b / 1024).toFixed(0) + " KB";
    return b + " B";
  }
  function fmtDate(ts) {
    try { return new Date(ts * 1000).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
    catch { return ""; }
  }
  function srcOf(it) { return api() + it.url; }

  async function load() {
    const grid = $("libGrid");
    if (grid && !lib.items.length) grid.innerHTML = '<div class="empty-note">Đang tải thư viện…</div>';
    try {
      const r = await fetch(api() + "/api/media");
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
      lib.items = d.items || [];
      // badge + sub
      const mb = ((d.total_size || 0) / 1048576).toFixed(1);
      if ($("libSub")) $("libSub").textContent = `${d.total} ảnh · ${mb} MB — ảnh Studio gen + upload`;
      const badge = $("libCount");
      if (badge) {
        badge.textContent = d.total;
        badge.classList.toggle("hidden", !d.total);
      }
      // filter project options
      const sel = $("libFilter");
      if (sel) {
        const cur = lib.project || "";
        const vids = [...new Set(lib.items.map((x) => x.video_id))].sort();
        sel.innerHTML = '<option value="">Tất cả project</option>' +
          vids.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
        sel.value = cur;
      }
      render();
    } catch (e) {
      if (grid) grid.innerHTML = '<div class="empty-note">Không tải được thư viện: ' + esc(e.message) + "</div>";
    }
  }

  function filtered() {
    const q = (lib.q || "").trim().toLowerCase();
    return lib.items.filter((it) => {
      if (lib.project && it.video_id !== lib.project) return false;
      if (q && !(it.name.toLowerCase().includes(q) || it.video_id.toLowerCase().includes(q))) return false;
      return true;
    });
  }

  function render() {
    const grid = $("libGrid");
    if (!grid) return;
    const rows = filtered();
    if (!rows.length) {
      grid.innerHTML = '<div class="empty-note">Chưa có ảnh nào khớp.<br>Gen ảnh trong ◈ Studio hoặc bấm + UPLOAD.</div>';
      return;
    }
    grid.innerHTML = "";
    const frag = document.createDocumentFragment();
    rows.forEach((it) => {
      const card = document.createElement("div");
      card.className = "lib-card";
      card.innerHTML =
        `<img loading="lazy" src="${srcOf(it)}" alt="${esc(it.name)}" />` +
        `<div class="lb"><b title="${esc(it.name)}">${esc(it.name)}</b>` +
        `<span class="ch">${esc(it.video_id)} · ${fmtSize(it.size)} · ${fmtDate(it.mtime)}</span>` +
        `<div class="acts"><button class="view">XEM</button><button class="dl">↓</button><button class="del">xoá</button></div></div>`;
      card.querySelector("img").onclick = () => openModal(it);
      card.querySelector(".view").onclick = () => openModal(it);
      card.querySelector(".dl").onclick = (e) => { e.stopPropagation(); downloadItem(it); };
      card.querySelector(".del").onclick = async (e) => {
        e.stopPropagation();
        if (!confirm(`Xoá ảnh "${it.name}"?`)) return;
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const r = await fetch(api() + "/api/media/" + encodeURIComponent(it.name), { method: "DELETE" });
          const d = await r.json();
          if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
          lib.items = lib.items.filter((x) => x.name !== it.name);
          toast("Đã xoá ảnh");
          await load();
        } catch (err) { toast("Lỗi xoá: " + err.message); }
        finally { btn.disabled = false; }
      };
      frag.appendChild(card);
    });
    grid.appendChild(frag);
  }

  let modalItem = null;
  function openModal(it) {
    modalItem = it;
    $("libModalImg").src = srcOf(it);
    $("libModalName").textContent = it.name;
    $("libModalMeta").textContent = `${it.video_id} · ${fmtSize(it.size)} · ${fmtDate(it.mtime)}`;
    $("libModal").classList.remove("hidden");
  }
  function closeModal() {
    $("libModal").classList.add("hidden");
    $("libModalImg").src = "";
    modalItem = null;
  }

  function downloadItem(it) {
    const a = document.createElement("a");
    a.href = srcOf(it);
    a.download = it.name;
    a.target = "_blank";
    a.click();
  }

  async function copyItem(it) {
    try {
      const r = await fetch(srcOf(it));
      const blob = await r.blob();
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      toast("Đã copy ảnh vào clipboard");
    } catch {
      // fallback: copy URL
      try { await navigator.clipboard.writeText(srcOf(it)); toast("Đã copy link ảnh"); }
      catch { toast("Không copy được — bấm ↓ TẢI VỀ nhé"); }
    }
  }

  async function uploadFiles(files) {
    if (!files || !files.length) return;
    let ok = 0;
    for (const f of [...files].slice(0, 10)) {
      const dataUrl = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result);
        fr.onerror = rej;
        fr.readAsDataURL(f);
      });
      try {
        const r = await fetch(api() + "/api/media/upload", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: f.name, image: dataUrl }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
        ok++;
      } catch (e) { toast("Upload lỗi (" + f.name + "): " + e.message); }
    }
    if (ok) { toast(`Đã upload ${ok} ảnh`); load(); }
    $("libFile").value = "";
  }

  /* ---------- Picker: chọn 1 ảnh cũ trong library gán cho đối tượng ---------- */
  let pickResolve = null, pickQuery = "";
  async function ensureItems() {
    if (lib.items.length) return lib.items;
    const r = await fetch(api() + "/api/media");
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
    lib.items = d.items || [];
    return lib.items;
  }
  function renderPicker() {
    const grid = $("libPickerGrid");
    if (!grid) return;
    const q = (pickQuery || "").trim().toLowerCase();
    const rows = lib.items.filter((it) =>
      !q || it.name.toLowerCase().includes(q) || (it.video_id || "").toLowerCase().includes(q));
    if (!rows.length) {
      grid.innerHTML = '<div class="empty-note">Thư viện chưa có ảnh nào khớp.<br>Sang tab Media để gen/upload thêm.</div>';
      return;
    }
    grid.innerHTML = "";
    const frag = document.createDocumentFragment();
    rows.forEach((it) => {
      const card = document.createElement("div");
      card.className = "lib-pick";
      card.title = "Click để chọn ảnh này";
      const img = document.createElement("img");
      img.loading = "lazy"; img.src = srcOf(it); img.alt = it.name;
      const cap = document.createElement("small");
      cap.textContent = it.name;
      card.appendChild(img); card.appendChild(cap);
      card.onclick = () => pickDone(srcOf(it), it);
      frag.appendChild(card);
    });
    grid.appendChild(frag);
  }
  function pickDone(url, it) {
    $("libPicker").classList.add("hidden");
    if (it) toast("Đã chọn ảnh " + it.name);
    const fn = pickResolve;
    pickResolve = null;
    if (fn) fn(url || null);
  }
  // Mở picker chọn ảnh cũ. Resolve URL ảnh (null nếu đóng không chọn).
  async function pick() {
    if (pickResolve) return null; // đang mở picker khác
    try { await ensureItems(); }
    catch (e) { toast("Không tải được library: " + e.message); return null; }
    if ($("libPickerSearch")) $("libPickerSearch").value = "";
    pickQuery = "";
    renderPicker();
    $("libPicker").classList.remove("hidden");
    if ($("libPickerSearch")) setTimeout(() => $("libPickerSearch").focus(), 50);
    return new Promise((res) => { pickResolve = res; });
  }

  function bind() {
    if (window.__libBound) return;
    window.__libBound = true;
    if ($("libSearch")) $("libSearch").addEventListener("input", (e) => { lib.q = e.target.value; render(); });
    if ($("libFilter")) $("libFilter").addEventListener("change", (e) => { lib.project = e.target.value; render(); });
    if ($("libRefreshBtn")) $("libRefreshBtn").onclick = () => load();
    if ($("libUploadBtn")) $("libUploadBtn").onclick = () => $("libFile").click();
    if ($("libFile")) $("libFile").addEventListener("change", (e) => uploadFiles(e.target.files));
    if ($("libModalClose")) $("libModalClose").onclick = closeModal;
    if ($("libModal")) $("libModal").addEventListener("click", (e) => { if (e.target.id === "libModal") closeModal(); });
    if ($("libModalDl")) $("libModalDl").onclick = () => modalItem && downloadItem(modalItem);
    if ($("libModalCopy")) $("libModalCopy").onclick = () => modalItem && copyItem(modalItem);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("libModal").classList.contains("hidden")) closeModal(); });
    if ($("libPickerSearch")) $("libPickerSearch").addEventListener("input", (e) => { pickQuery = e.target.value; renderPicker(); });
    if ($("libPickerClose")) $("libPickerClose").onclick = () => pickDone(null);
    if ($("libPicker")) $("libPicker").addEventListener("click", (e) => { if (e.target.id === "libPicker") pickDone(null); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $("libPicker") && !$("libPicker").classList.contains("hidden")) pickDone(null);
    });
  }

  document.addEventListener("DOMContentLoaded", bind);
  if (document.readyState !== "loading") bind();
  window.MediaLibrary = { load, render, pick };
})();
