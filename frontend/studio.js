/* ═══ STUDIO BOARD — node editor tạo hình nhân vật ═══
   Node: char (mô tả) · ref (ảnh mẫu) · gen (gen ảnh)
   Dây: desc (vàng) · image (cyan). Kéo từ cổng ra cổng để nối. */
(function () {
  const $ = (id) => document.getElementById(id);
  const Y = () => window.YT || {};
  const S = {
    nodes: new Map(), edges: [], seq: 1,
    pan: { x: 60, y: 40 }, zoom: 1,
    pending: null, loadedVid: null, saveT: null, loadPromise: null,
  };
  const KIND_LABEL = { character: "● NV", place: "▲ nơi", object: "◆ vật", narrator: "◇ kể" };

  const vp = () => $("boardViewport");
  const world = () => $("boardWorld");
  const layer = () => $("nodeLayer");
  const svg = () => $("wires");

  function api() { return (Y().state && location.port === "5173") ? "http://127.0.0.1:8123" : ""; }
  const toast = (m) => (Y().toast ? Y().toast(m) : alert(m));

  /* ---------- transform / pan / zoom ---------- */
  function applyT() {
    world().style.transform = `translate(${S.pan.x}px,${S.pan.y}px) scale(${S.zoom})`;
    drawWires();
  }
  function toWorld(cx, cy) {
    const r = vp().getBoundingClientRect();
    return { x: (cx - r.left - S.pan.x) / S.zoom, y: (cy - r.top - S.pan.y) / S.zoom };
  }
  function centerWorld() {
    const r = vp().getBoundingClientRect();
    return { x: (r.width / 2 - S.pan.x) / S.zoom, y: (r.height / 2 - S.pan.y) / S.zoom };
  }

  /* ---------- wires ---------- */
  function portCenter(nodeId, pname, dir) {
    const el = layer().querySelector(`[data-node="${nodeId}"] .port[data-p="${pname}"][data-dir="${dir}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect(), v = vp().getBoundingClientRect();
    return {
      x: (r.left + r.width / 2 - v.left - S.pan.x) / S.zoom,
      y: (r.top + r.height / 2 - v.top - S.pan.y) / S.zoom,
    };
  }
  function pathD(a, b) {
    const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
    return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
  }
  function drawWires() {
    const s = svg();
    s.setAttribute("width", 6000); s.setAttribute("height", 6000);
    s.innerHTML = "";
    const NS = "http://www.w3.org/2000/svg";
    for (const e of S.edges) {
      const a = portCenter(e.from.node, e.from.port, "out");
      const b = portCenter(e.to.node, e.to.port, "in");
      if (!a || !b) continue;
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", pathD(a, b));
      p.setAttribute("class", "wire " + (e.kind === "image" ? "image" : "desc"));
      p.dataset.edge = e.id;
      p.innerHTML = `<title>click để xoá dây</title>`;
      s.appendChild(p);
    }
    if (S.pending && S.pending.mouse) {
      const { from, mouse } = S.pending;
      const a = portCenter(from.node, from.port, "out") || portCenter(from.node, from.port, "in");
      if (a) {
        const p = document.createElementNS(NS, "path");
        p.setAttribute("d", pathD(from.dir === "out" ? a : mouse, from.dir === "out" ? mouse : a));
        p.setAttribute("class", "wire temp " + (from.kind === "image" ? "image" : "desc"));
        s.appendChild(p);
      }
    }
  }

  /* ---------- nodes ---------- */
  function esc(s) { return (window.YT ? Y().esc : (x) => x)((s || "").toString()); }
  function addNode(type, x, y, data) {
    // id không bao giờ trùng — kể cả khi board server chưa tải xong (seq còn cũ)
    let id = "n" + (S.seq++);
    while (S.nodes.has(id)) id = "n" + (S.seq++);
    const node = { id, type, x: Math.round(x), y: Math.round(y), data: data || defaultData(type) };
    S.nodes.set(id, node);
    renderNode(node);
    refreshEmpty(); drawWires(); queueSave();
    return node;
  }
  function defaultData(type) {
    if (type === "char") return { name: "Nhân vật mới", kind: "character", title: "", gender: "", age: "", appearance: "", personality: "", description: "" };
    if (type === "txt") return { title: "Ghi chú", text: "" };
    if (type === "ref") return { img: "", label: "Ảnh mẫu" };
    return { style: "anime", aspect: "1:1", extra: "", result: "", meta: "",
             engine: ((window.YT && YT.settings && YT.settings.studio_engine) || "gemini") };
  }
  // Card gen: gen = nhân vật (không nền) · bg = bối cảnh · obj = vật phẩm (không nền)
  const GEN_CFG = {
    gen: { kind: "character", title: "▸ GEN NHÂN VẬT", save: "■ LƯU VÀO NHÂN VẬT", fallbackKind: "character",
           refHint: "Lấy nét vẽ và cách render từ ảnh mẫu. Nhân vật, ngoại hình và trang phục theo card mô tả; không sao chép nguyên ảnh mẫu.",
           needRef: "Giữ phong cách ảnh mẫu: upload ảnh và nối vào cổng ref của card Gen trước" },
    bg: { kind: "background", title: "▲ GEN BỐI CẢNH", save: "■ LƯU VÀO BỐI CẢNH", fallbackKind: "place",
          refHint: "Nối NHIỀU ảnh vào cổng ref: ảnh ĐẦU làm chuẩn phong cách, các ảnh sau là thành phần ghép vào cảnh (gian hàng, nhà cửa…). Bấm vào từng dây để xoá bớt.",
          needRef: "Giữ phong cách ảnh mẫu: upload ảnh và nối vào cổng ref của card Gen trước" },
    obj: { kind: "object", title: "◆ GEN VẬT", save: "■ LƯU VÀO VẬT", fallbackKind: "object",
           refHint: "Lấy nét vẽ và cách render từ ảnh mẫu. Hình dáng vật theo card mô tả; không sao chép nguyên ảnh mẫu.",
           needRef: "Giữ phong cách ảnh mẫu: upload ảnh và nối vào cổng ref của card Gen trước" },
    sc: { kind: "scene", title: "▣ GEN PHÂN CẢNH", save: "■ LƯU VÀO PHÂN CẢNH", fallbackKind: "character",
          refHint: "Mỗi thành phần trong cảnh có 1 cổng riêng ghi tên — nối card mô tả đúng tên vào đúng cổng. Nối NHIỀU ảnh vào cổng ref: nhân vật (giữ mặt/trang phục), bối cảnh, vật phẩm trong cảnh. Ảnh ĐẦU làm chuẩn phong cách khi chọn Giữ phong cách.",
          needRef: "Giữ phong cách ảnh mẫu: upload ảnh và nối vào cổng ref của card Gen trước" },
  };
  const genCfgOf = (type) => GEN_CFG[type] || GEN_CFG.gen;
  const genKindOf = (type) => genCfgOf(type).kind;
  function nodeEl(id) { return layer().querySelector(`[data-node="${id}"]`); }
  function savedEntity(data) {
    const kind = ["character", "place", "object"].includes(data.kind) ? data.kind : "character";
    if (Y().findEntity) return Y().findEntity(kind, data);
    if (kind === "character" && Y().findCharacter) return Y().findCharacter(data);
    return null;
  }
  function savedCharacter(data) { return savedEntity({ ...data, kind: "character" }); }
  const KIND_VI = { character: "nhân vật", place: "địa điểm", object: "vật phẩm", narrator: "người kể" };
  // Nhãn từng ảnh đính kèm theo thứ tự nối dây — backend đưa vào prompt để biết ảnh nào là đối tượng nào
  function refLabelFor(nodeId) {
    const n = S.nodes.get(nodeId);
    if (!n) return "";
    if (n.type === "ref") return (n.data.label || "ảnh mẫu") + " (ảnh tham chiếu)";
    if (n.type === "char") return `${n.data.name || "mô tả"} (${KIND_VI[n.data.kind] || n.data.kind || "mô tả"})`;
    if (["gen", "bg", "obj", "sc"].includes(n.type)) return `kết quả ${genCfgOf(n.type).title}`;
    return "";
  }
  // Text đầy đủ của 1 card để làm input thoại/ngữ cảnh/bố cục/custom
  function nodeTextOf(n) {
    if (!n) return "";
    if (n.type === "txt") return (n.data.text || "").trim();
    const d = n.data || {};
    return [d.name, d.title, d.appearance, d.description, d.personality]
      .map((x) => (x || "").trim()).filter(Boolean).join(" — ");
  }
  function sceneCastLine(scene) {
    const cast = (scene && scene.cast) || [];
    if (!cast.length) return "chưa chọn phân cảnh — chọn ở dropdown hoặc Dựng từ danh sách";
    return "gồm: " + cast.map((c) => c.name).join(" · ");
  }
  // Icon từng loại thành phần trong phân cảnh (đồng bộ style đơn sắc của app)
  const MEMBER_ICON = { character: "●", place: "▲", object: "◆", narrator: "◇", custom: "≡", unknown: "?" };
  const normName = (s) => (s || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi");
  // Danh sách cổng input riêng của card Gen phân cảnh — mỗi thành phần 1 cổng cast_<i>
  function sceneMemberPorts(scene) {
    return ((scene && scene.cast) || []).map((m, i) => ({ port: "cast_" + i, index: i, name: m.name || ("#" + (i + 1)), kind: m.kind || "unknown" }));
  }
  const isMemberPort = (port) => /^cast_\d+$/.test(port || "");
  // Card mô tả / text thành đối tượng cast gửi backend (dùng chung cho cổng thành viên + cổng chung)
  function nodeToCast(n) {
    if (!n) return null;
    if (n.type === "char")
      return { name: n.data.name || "", kind: n.data.kind || "character", title: n.data.title || "",
        gender: n.data.gender || "", age: n.data.age || "",
        appearance: n.data.appearance || "", personality: n.data.personality || "",
        description: n.data.description || "" };
    if (n.type === "txt")
      return { name: n.data.title || "Ghi chú", kind: "custom", description: n.data.text || "" };
    return null;
  }
  // Đổi phân cảnh / mở board cũ: giữ dây theo TÊN thành phần, dây không khớp (hoặc trùng cổng) chuyển về cổng chung (cũ)
  function remapSceneEdges(scNode) {
    const cast = (scNode.data.scene && scNode.data.scene.cast) || [];
    if (!cast.length) return;
    const srcName = (e) => {
      const src = S.nodes.get(e.from.node);
      return normName(src && (src.type === "char" ? src.data.name : (src.data.title || "")));
    };
    const wantOf = (e) => {
      const idx = cast.findIndex((m) => normName(m.name) === srcName(e));
      return idx >= 0 ? "cast_" + idx : "cast";
    };
    const taken = new Set();
    for (const e of S.edges) { // pass 1: giữ dây đã đúng cổng
      if (e.to.node !== scNode.id || !isMemberPort(e.to.port)) continue;
      if (wantOf(e) === e.to.port) taken.add(e.to.port);
    }
    for (const e of S.edges) { // pass 2: chuyển dây còn lại về đúng cổng
      if (e.to.node !== scNode.id) continue;
      if (e.to.port !== "cast" && !isMemberPort(e.to.port)) continue;
      const want = wantOf(e);
      if (want === e.to.port) { taken.add(want); continue; }
      const fin = (want !== "cast" && taken.has(want)) ? "cast" : want;
      e.to.port = fin;
      if (fin !== "cast") taken.add(fin);
    }
  }
  function characterImage(data) { return savedEntity(data)?.image || data.image || ""; }
  // Gán ảnh library cho đối tượng rồi refresh mọi card mô tả đang link tới nó
  async function assignLibraryImage(kind, name, entityId) {
    if (!window.MediaLibrary || !window.MediaLibrary.pick) { toast("Tải lại trang để dùng library picker"); return null; }
    const url = await window.MediaLibrary.pick();
    if (!url) return null;
    const saveFn = Y().saveEntityImage;
    if (!saveFn) { toast("Chức năng lưu ảnh chưa sẵn sàng — tải lại trang"); return null; }
    const entity = await saveFn(
      { video_id: Y().state?.data?.video_id || null, kind, name, entity_id: entityId || "" },
      url, { from: "library" });
    for (const node of S.nodes.values()) {
      if (node.type !== "char") continue;
      const linked = savedEntity(node.data);
      if (linked?.entity_id === entity.entity_id && (node.data.kind || "character") === kind) {
        node.data.entity_id = entity.entity_id;
        node.data.image = entity.image;
        renderNode(node);
      }
    }
    drawWires();
    return entity;
  }
  function characterData(e) {
    return { name: e.name, kind: e.kind || "character", entity_id: e.entity_id || "",
      title: e.title || "", gender: e.gender || "", age: e.age || "",
      appearance: e.appearance || "", personality: e.personality || "",
      description: e.description || "", image: e.image || "" };
  }

  function renderNode(n) {
    const old = nodeEl(n.id);
    if (old) old.remove();
    const d = document.createElement("div");
    d.className = "node " + n.type;
    d.dataset.node = n.id;
    d.style.left = n.x + "px"; d.style.top = n.y + "px";
    if (n.type === "char") {
      const image = characterImage(n.data);
      d.innerHTML =
        `<div class="node-h">● MÔ TẢ <span style="color:var(--dim)">${esc(n.data.kind || "")}</span><button class="x" title="Xoá card">×</button></div>` +
        `<div class="node-b">` +
        `<input type="text" data-f="name" value="${esc(n.data.name)}" placeholder="Tên nhân vật / vật thể" />` +
        `<input type="text" data-f="title" value="${esc(n.data.title || "")}" placeholder="Danh xưng (VD: anh cả…)" />` +
        `<div class="node-row"><input type="text" data-f="gender" value="${esc(n.data.gender || "")}" placeholder="Giới tính (nam/nữ)" style="flex:1;min-width:0" /><input type="text" data-f="age" value="${esc(n.data.age || "")}" placeholder="Độ tuổi (VD: 30, trung niên)" style="flex:1;min-width:0" /></div>` +
        `<textarea data-f="appearance" rows="2" placeholder="Ngoại hình…">${esc(n.data.appearance || "")}</textarea>` +
        `<textarea data-f="description" rows="3" placeholder="Mô tả đầy đủ…">${esc(n.data.description || "")}</textarea>` +
        (image ? `<img class="char-image" src="${esc(image)}" alt="Ảnh nhân vật đã lưu" />` : "") +
        `<div class="node-row"><button class="dl-btn pick-library" style="flex:1" title="Chọn ảnh cũ trong library gán cho card này">▣ LIBRARY</button></div>` +
        `<div class="port-row r">desc <span class="port out" data-p="desc" data-dir="out" data-kind="desc" title="Kéo dây desc → cổng desc của Gen"></span></div>` +
        `<div class="port-row r">image ${image ? "(đã lưu)" : "(chưa lưu ảnh)"} <span class="port out" data-p="image" data-dir="out" data-kind="image" title="Ảnh nhân vật đã lưu → nối vào cổng ref của Gen"></span></div>` +
        `</div>`;
    } else if (n.type === "txt") {
      d.innerHTML =
        `<div class="node-h">≡ TEXT<button class="x" title="Xoá card">×</button></div>` +
        `<div class="node-b">` +
        `<input type="text" data-f="title" value="${esc(n.data.title || "")}" placeholder="Tiêu đề (VD: Thoại, Ngữ cảnh, Bố cục…)" />` +
        `<textarea data-f="text" rows="4" placeholder="Nội dung — nối dây desc sang card Gen phân cảnh…">${esc(n.data.text || "")}</textarea>` +
        `<div class="port-row r">desc <span class="port out" data-p="desc" data-dir="out" data-kind="desc" title="Kéo dây desc → cổng tên thành phần / voice / ctx / layout của Gen phân cảnh"></span></div>` +
        `</div>`;
    } else if (n.type === "ref") {
      d.innerHTML =
        `<div class="node-h">▣ ẢNH MẪU<button class="x" title="Xoá card">×</button></div>` +
        `<div class="node-b">` +
        (n.data.img ? `<img class="ref-prev show" src="${n.data.img}" />` : `<img class="ref-prev" />`) +
        `<div class="node-row"><button class="dl-btn up-btn" style="flex:1">↑ UPLOAD</button><button class="dl-btn paste-btn" style="flex:1" title="Dán ảnh từ clipboard (chụp màn hình / copy ảnh rồi bấm, hoặc bấm vào card rồi Ctrl+V)">⧉ DÁN ẢNH</button></div>` +
        `<input type="file" accept="image/*" style="display:none" />` +
        `<div class="gen-meta">${n.data.img ? "đã có ảnh ref — nối dây sang Gen" : "chưa có ảnh — upload hoặc dán 1 ảnh mẫu"}</div>` +
        `<div class="port-row r">image <span class="port out" data-p="image" data-dir="out" data-kind="image" title="Kéo dây image → cổng ref của Gen"></span></div>` +
        `</div>`;
      const file = d.querySelector('input[type=file]');
      const setRefImg = (dataUrl) => {
        n.data.img = dataUrl;
        const im = d.querySelector(".ref-prev");
        im.src = dataUrl; im.classList.add("show");
        d.querySelector(".gen-meta").textContent = "đã có ảnh ref — nối dây sang Gen";
        queueSave();
      };
      const loadRefFile = (f) => {
        if (!f) return;
        if (f.type && !f.type.startsWith("image/")) { toast("Clipboard không có ảnh — copy/chụp ảnh trước đã"); return; }
        if (f.size > 4 * 1024 * 1024) { toast("Ảnh > 4MB — chọn ảnh nhỏ hơn"); return; }
        const rd = new FileReader();
        rd.onload = () => setRefImg(rd.result);
        rd.readAsDataURL(f);
      };
      d.querySelector(".up-btn").onclick = () => file.click();
      file.onchange = () => { loadRefFile(file.files[0]); file.value = ""; };
      d.querySelector(".paste-btn").onclick = async () => {
        try {
          if (!navigator.clipboard || !navigator.clipboard.read) throw new Error("trình duyệt không hỗ trợ — bấm vào card rồi Ctrl+V");
          const items = await navigator.clipboard.read();
          for (const item of items) {
            const type = (item.types || []).find((t) => t.startsWith("image/"));
            if (type) { loadRefFile(await item.getType(type)); return; }
          }
          toast("Clipboard không có ảnh — copy/chụp ảnh trước đã");
        } catch (e) { toast("Không dán được: " + (e.message || e)); }
      };
      // Ctrl+V thẳng vào card (bấm vào card trước để focus)
      d.addEventListener("paste", (e) => {
        const cd = e.clipboardData;
        if (!cd) return;
        const f = [...(cd.files || [])].find((x) => x.type.startsWith("image/")) ||
          [...(cd.items || [])].filter((x) => x.type.startsWith("image/")).map((x) => x.getAsFile())[0];
        if (f) { e.preventDefault(); e.stopPropagation(); loadRefFile(f); }
      });
    } else {
      const cfg = genCfgOf(n.type);
      const scenes = (Y().anState && Y().anState.result && Y().anState.result.scenes) || [];
      const sceneSel = n.type === "sc"
        ? `<div class="node-row"><label style="flex:1">PHÂN CẢNH<select data-f="scene_index">` +
          (scenes.length
            ? scenes.map((s) => `<option value="${s.index}"${String(n.data.scene_index) === String(s.index) ? " selected" : ""}>Cảnh ${s.index} — ${esc((s.summary || s.dialogue || "").slice(0, 42))}</option>`).join("")
            : `<option value="">Chạy PHÂN TÍCH trước</option>`) +
          `</select></label></div>` +
          `<div class="gen-meta">${sceneCastLine(n.data.scene)}</div>`
        : "";
      // Card Phân cảnh: mỗi thành phần trong cast = 1 cổng input riêng có tên (cast_0, cast_1…).
      // Cổng chung "cast" chỉ hiện khi: chưa có phân cảnh, hoặc còn dây cũ/không khớp cần giữ.
      let castPortsHtml = "";
      if (n.type === "sc") {
        const members = sceneMemberPorts(n.data.scene);
        const legacyWires = S.edges.some((e) => e.to.node === n.id && e.to.port === "cast");
        if (members.length) {
          castPortsHtml = members.map((m) =>
            `<div class="port-row l"><span class="port in" data-p="${m.port}" data-dir="in" data-kind="desc" title="Nối card mô tả của ${esc(m.name)}"></span><b class="mname">${esc(m.name)}</b><span class="mkind">${MEMBER_ICON[m.kind] || "?"}</span></div>`
          ).join("");
          if (legacyWires)
            castPortsHtml += `<div class="port-row l"><span class="port in" data-p="cast" data-dir="in" data-kind="desc" title="Dây cũ / không khớp tên — vẫn dùng được"></span>cast chung (cũ)</div>`;
        } else {
          castPortsHtml = `<div class="port-row l"><span class="port in" data-p="cast" data-dir="in" data-kind="desc" title="Nối TỪNG card mô tả nhân vật / địa điểm / vật phẩm (nhiều dây)"></span>cast ×nhiều (NV · nơi · vật)</div>`;
        }
      }
      d.innerHTML =
        `<div class="node-h">${cfg.title}<button class="x" title="Xoá card">×</button></div>` +
        `<div class="node-b">` +
        sceneSel +
        (n.type === "sc"
          ? castPortsHtml +
          `<div class="port-row l"><span class="port in" data-p="voice" data-dir="in" data-kind="desc" title="Nối card Text chứa thoại"></span>voice (thoại)</div>` +
          `<div class="port-row l"><span class="port in" data-p="ctx" data-dir="in" data-kind="desc" title="Nối card Text chứa ngữ cảnh & tình huống"></span>ctx (ngữ cảnh)</div>` +
          `<div class="port-row l"><span class="port in" data-p="layout" data-dir="in" data-kind="desc" title="Nối card Text chứa bố cục đối tượng"></span>layout (bố cục)</div>` +
          `<div class="port-row l"><span class="port in" data-p="desc" data-dir="in" data-kind="desc" title="Card mô tả custom — chỉ đạo thêm, ưu tiên cao nhất"></span>desc custom (optional)</div>`
          : `<div class="port-row l"><span class="port in" data-p="desc" data-dir="in" data-kind="desc" title="Nối từ Card mô tả"></span>desc (bắt buộc)</div>`) +
        (n.type === "bg"
          ? `<div class="port-row l"><span class="port in" data-p="ref" data-dir="in" data-kind="image" title="Nối NHIỀU ảnh: ảnh đầu = chuẩn phong cách, ảnh sau = thành phần ghép vào"></span>ref ×nhiều (đầu=style, sau=thành phần)</div>`
          : n.type === "sc"
          ? `<div class="port-row l"><span class="port in" data-p="ref" data-dir="in" data-kind="image" title="Nối NHIỀU ảnh: nhân vật, bối cảnh, vật phẩm trong cảnh"></span>ref ×nhiều (NV + cảnh + vật)</div>`
          : `<div class="port-row l"><span class="port in" data-p="ref" data-dir="in" data-kind="image" title="Nối từ Ảnh mẫu (optional)"></span>ref (optional)</div>`) +
        `<div class="node-row"><label>STYLE<select data-f="style">` +
        [["anime", "Anime"], ["realistic", "Realistic"], ["3d", "3D render"], ["comic", "Comic"], ["ink", "Ink sketch"], ["reference", "Giữ phong cách ảnh mẫu"]]
          .map(([v, t]) => `<option value="${v}"${n.data.style === v ? " selected" : ""}>${t}</option>`).join("") +
        `</select></label><label>KHUNG<select data-f="aspect">` +
        [["1:1", "1:1 vuông"], ["3:4", "3:4 dọc"], ["9:16", "9:16 story"], ["16:9", "16:9 ngang"]]
          .map(([v, t]) => `<option value="${v}"${n.data.aspect === v ? " selected" : ""}>${t}</option>`).join("") +
        `</select></label></div>` +
        `<div class="gen-meta ref-style-hint${n.data.style === "reference" ? "" : " hidden"}">${cfg.refHint}</div>` +
        `<input type="text" data-f="extra" value="${esc(n.data.extra || "")}" placeholder="Yêu cầu thêm (VD: giáp sắt, tóc bạc…)" />` +
        `<div class="node-row"><label style="flex:1">ENGINE<select data-f="engine">` +
        [["gemini", "▸ Gemini API (key)"], ["chatgpt", "◇ ChatGPT web (Plus)"]]
          .map(([v, t]) => `<option value="${v}"${(n.data.engine || "gemini") === v ? " selected" : ""}>${t}</option>`).join("") +
        `</select></label></div>` +
        `<button class="gen-btn">▸ GEN ẢNH</button>` +
        (n.data.result ? `<img class="gen-out show" src="${n.data.result}" />` : `<img class="gen-out" />`) +
        `<div class="gen-meta gen-status">${esc(n.data.meta || "nối dây desc (+ref) rồi bấm GEN")}</div>` +
        `<div class="node-row"><button class="dl-btn dl-img" style="flex:1">↓ tải ảnh</button></div>` +
        `<button class="dl-btn save-character"${n.data.result ? "" : " disabled"}>${cfg.save}</button>` +
        `<div class="port-row r">image <span class="port out" data-p="result" data-dir="out" data-kind="image" title="Ảnh kết quả (nối tiếp nếu cần)"></span></div>` +
        `</div>`;
      d.querySelector(".gen-btn").onclick = () => runGen(n.id);
      d.querySelector(".save-character").onclick = () => saveToCharacter(n.id);
      d.querySelector(".dl-img").onclick = () => {
        if (!n.data.result) return toast("Chưa có ảnh để tải");
        const a = document.createElement("a");
        a.href = n.data.result; a.download = (n.data.fname || "character") + ".png"; a.click();
      };
    }
    // chọn ảnh cũ trong library gán cho card mô tả
    const plBtn = n.type === "char" && d.querySelector(".pick-library");
    if (plBtn) plBtn.onclick = async () => {
      plBtn.disabled = true;
      try {
        const linked = savedEntity(n.data);
        const validKind = ["character", "place", "object"].includes(n.data.kind);
        if (linked?.entity_id || (validKind && (n.data.name || "").trim())) {
          // có entity (hoặc card đúng loại) → lưu vào đối tượng để dùng chung mọi nơi
          const entity = await assignLibraryImage(
            validKind ? n.data.kind : "character",
            linked?.name || n.data.name, linked?.entity_id || "");
          if (entity) {
            n.data.entity_id = entity.entity_id;
            n.data.image = entity.image;
            renderNode(n); drawWires(); queueSave();
            renderEnts($("stSearch") ? $("stSearch").value : "");
            toast(`Đã gán ảnh library cho "${entity.name}"`);
          }
        } else {
          // card tự do (không rõ loại) → chỉ lưu ảnh theo board
          if (!window.MediaLibrary || !window.MediaLibrary.pick) return toast("Tải lại trang để dùng library picker");
          const url = await window.MediaLibrary.pick();
          if (!url) return;
          n.data.image = url;
          renderNode(n); drawWires(); queueSave();
          toast("Đã gán ảnh library cho card");
        }
      } catch (e) { toast("Lỗi gán ảnh: " + (e.message || e)); }
      finally { const b = nodeEl(n.id) && nodeEl(n.id).querySelector(".pick-library"); if (b) b.disabled = false; }
    };
    // bind text fields
    d.querySelectorAll("[data-f]").forEach((inp) => {
      inp.addEventListener("input", () => { n.data[inp.dataset.f] = inp.value; queueSave(); });
      inp.addEventListener("change", () => {
        n.data[inp.dataset.f] = inp.value;
        if (inp.dataset.f === "style") {
          d.querySelector(".ref-style-hint").classList.toggle("hidden", inp.value !== "reference");
          drawWires();
        }
        if (inp.dataset.f === "scene_index" && n.type === "sc") {
          const snap = snapshotScene(parseInt(inp.value, 10));
          n.data.scene = snap;
          if (snap) n.data.scene_index = snap.index;
          remapSceneEdges(n); // giữ dây theo tên thành phần của cảnh mới
          renderNode(n); drawWires(); queueSave();
          return;
        }
        queueSave();
      });
      inp.addEventListener("pointerdown", (e) => e.stopPropagation());
    });
    d.querySelector(".x").onclick = () => delNode(n.id);
    // drag node bằng header
    const h = d.querySelector(".node-h");
    h.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".x")) return;
      e.stopPropagation();
      const startWX = n.x, startWY = n.y, sx = e.clientX, sy = e.clientY;
      document.querySelectorAll(".node.sel").forEach((x) => x.classList.remove("sel"));
      d.classList.add("sel");
      const mv = (ev) => {
        n.x = Math.round(startWX + (ev.clientX - sx) / S.zoom);
        n.y = Math.round(startWY + (ev.clientY - sy) / S.zoom);
        d.style.left = n.x + "px"; d.style.top = n.y + "px";
        drawWires();
      };
      const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); queueSave(); };
      window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
    });
    d.querySelectorAll("img").forEach((image) => image.addEventListener("load", drawWires));
    layer().appendChild(d);
  }

  function delNode(id) {
    S.nodes.delete(id);
    S.edges = S.edges.filter((e) => e.from.node !== id && e.to.node !== id);
    const el = nodeEl(id);
    if (el) el.remove();
    refreshEmpty(); drawWires(); queueSave();
  }

  function findEdgeTo(nodeId, port) {
    return S.edges.find((e) => e.to.node === nodeId && e.to.port === port);
  }
  function nodeOutData(nodeId, port) {
    const n = S.nodes.get(nodeId);
    if (!n) return null;
    if (n.type === "char" && port === "desc") return { kind: "desc", data: n.data };
    if (n.type === "char" && port === "image") return { kind: "image", data: characterImage(n.data) };
    if (n.type === "ref" && port === "image") return { kind: "image", data: n.data.img };
    if (n.type === "gen" && port === "result") return { kind: "image", data: n.data.result };
    return null;
  }

  /* ---------- kéo dây ---------- */
  document.addEventListener("pointerdown", (e) => {
    const p = e.target.closest && e.target.closest(".port");
    if (!p || !$("studioPage") || $("studioPage").classList.contains("hidden")) return;
    e.stopPropagation(); e.preventDefault();
    const holder = p.closest(".node");
    const from = { node: holder.dataset.node, port: p.dataset.p, dir: p.dataset.dir, kind: p.dataset.kind };
    S.pending = { from, mouse: toWorld(e.clientX, e.clientY) };
    const mv = (ev) => { if (S.pending) { S.pending.mouse = toWorld(ev.clientX, ev.clientY); drawWires(); } };
    const up = (ev) => {
      window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up);
      const t = document.elementFromPoint(ev.clientX, ev.clientY);
      const tp = t && t.closest ? t.closest(".port") : null;
      const pend = S.pending; S.pending = null; drawWires();
      if (!tp || !pend) return;
      const th = tp.closest(".node");
      if (!th) return;
      const to = { node: th.dataset.node, port: tp.dataset.p, dir: tp.dataset.dir, kind: tp.dataset.kind };
      tryConnect(pend.from, to);
    };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  });

  function tryConnect(a, b) {
    // chuẩn hoá: out -> in
    let out = a.dir === "out" ? a : (b.dir === "out" ? b : null);
    let inp = a.dir === "in" ? a : (b.dir === "in" ? b : null);
    if (!out || !inp) return toast("Nối từ cổng ra (phải) sang cổng vào (trái)");
    if (out.node === inp.node) return toast("Không nối trong cùng 1 card");
    const ok = (out.kind === "desc" && inp.kind === "desc") || (out.kind === "image" && inp.kind === "image");
    if (!ok) return toast("Dây không khớp: desc→desc, image→ref");
    // Card Bối cảnh / Phân cảnh nhận nhiều dây ảnh: ảnh đầu = chuẩn phong cách, ảnh sau = thành phần.
    // Cổng chung cast (cũ) của Phân cảnh nhận nhiều dây mô tả.
    // Cổng thành viên cast_<i> mỗi cổng đúng 1 dây — nối card khác vào thì thay dây cũ.
    const inpType = (S.nodes.get(inp.node) || {}).type;
    const multiRef = inp.port === "ref" && (inpType === "bg" || inpType === "sc");
    const multiCast = inp.port === "cast" && inpType === "sc";
    const memberPort = isMemberPort(inp.port) && inpType === "sc";
    if (multiRef || multiCast) {
      const cap = multiRef ? 5 : 8;
      if (S.edges.some((e) => e.to.node === inp.node && e.to.port === inp.port && e.from.node === out.node && e.from.port === out.port))
        return toast(multiRef ? "Ảnh này đã nối vào card rồi" : "Card này đã nối vào cổng cast rồi");
      const nWires = S.edges.filter((e) => e.to.node === inp.node && e.to.port === inp.port).length;
      if (nWires >= cap) return toast(`Cổng này nhận tối đa ${cap} dây`);
    } else if (memberPort) {
      if (S.edges.some((e) => e.to.node === inp.node && e.to.port === inp.port && e.from.node === out.node && e.from.port === out.port))
        return toast("Card này đã nối vào cổng này rồi");
      // mỗi cổng thành viên chỉ 1 dây → thay dây cũ
      S.edges = S.edges.filter((e) => !(e.to.node === inp.node && e.to.port === inp.port));
    } else {
      S.edges = S.edges.filter((e) => !(e.to.node === inp.node && e.to.port === inp.port));
    }
    S.edges.push({ id: "e" + Date.now() + Math.floor(Math.random() * 999), from: { node: out.node, port: out.port }, to: { node: inp.node, port: inp.port }, kind: out.kind });
    drawWires(); queueSave();
  }

  /* ---------- pan / zoom / drop ---------- */
  function bindBoard() {
    if (window.__studioBound) return;
    window.__studioBound = true;
    const v = vp();
    // pan nền
    v.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".node") || e.target.closest(".port")) return;
      const sx = e.clientX, sy = e.clientY, px = S.pan.x, py = S.pan.y;
      const mv = (ev) => { S.pan.x = px + (ev.clientX - sx); S.pan.y = py + (ev.clientY - sy); applyT(); };
      const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
    });
    v.addEventListener("wheel", (e) => {
      e.preventDefault();
      // pinch-to-zoom trên trackpad đi kèm ctrlKey → zoom; còn lại (cuộn 2 ngón / chuột) → pan
      if (!e.ctrlKey) {
        S.pan.x -= e.deltaX;
        S.pan.y -= e.deltaY;
        applyT();
        return;
      }
      const f = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      const w = toWorld(e.clientX, e.clientY);
      S.zoom = Math.min(2, Math.max(0.3, S.zoom * f));
      const r = v.getBoundingClientRect();
      S.pan.x = e.clientX - r.left - w.x * S.zoom;
      S.pan.y = e.clientY - r.top - w.y * S.zoom;
      $("zoomReset").textContent = Math.round(S.zoom * 100) + "%";
      applyT();
    }, { passive: false });
    v.addEventListener("dragover", (e) => e.preventDefault());
    v.addEventListener("drop", (e) => {
      e.preventDefault();
      const pos = toWorld(e.clientX, e.clientY);
      const mod = e.dataTransfer.getData("application/x-mod");
      const ent = e.dataTransfer.getData("application/x-ent");
      const scn = e.dataTransfer.getData("application/x-scene");
      if (mod) { addNode(mod, pos.x - 120, pos.y - 20); return; }
      if (scn) { buildScenePackage(parseInt(scn, 10), pos.x - 120, pos.y - 20); return; }
      if (ent) {
        try {
          const d = JSON.parse(ent);
          addNode("char", pos.x - 120, pos.y - 20, characterData(d));
        } catch {}
      }
    });
    svg().addEventListener("click", (e) => {
      const id = e.target.dataset && e.target.dataset.edge;
      if (!id) return;
      S.edges = S.edges.filter((x) => x.id !== id);
      drawWires(); queueSave(); toast("Đã xoá dây");
    });
    $("zoomIn").onclick = () => { S.zoom = Math.min(2, S.zoom * 1.2); $("zoomReset").textContent = Math.round(S.zoom * 100) + "%"; applyT(); };
    $("zoomOut").onclick = () => { S.zoom = Math.max(0.3, S.zoom / 1.2); $("zoomReset").textContent = Math.round(S.zoom * 100) + "%"; applyT(); };
    $("zoomReset").onclick = () => { S.zoom = 1; S.pan = { x: 60, y: 40 }; $("zoomReset").textContent = "100%"; applyT(); };
    $("boardClear").onclick = () => {
      if (!S.nodes.size) return;
      if (!confirm("Xoá hết node + dây trên board?")) return;
      S.nodes.clear(); S.edges = []; layer().innerHTML = "";
      refreshEmpty(); drawWires(); queueSave();
    };
    $("boardSave").onclick = () => saveBoard(true);
    // palette: kéo thả + click để thêm
    document.querySelectorAll(".st-mod").forEach((m) => {
      m.addEventListener("dragstart", (e) => e.dataTransfer.setData("application/x-mod", m.dataset.mod));
      m.addEventListener("click", () => { const c = centerWorld(); addNode(m.dataset.mod, c.x - 120, c.y - 60); });
    });
    $("stSearch").addEventListener("input", (e) => renderEnts(e.target.value));
    document.querySelectorAll(".st-tab").forEach((t) => {
      t.addEventListener("click", () => { S.entTab = t.dataset.k; renderEnts($("stSearch") ? $("stSearch").value : ""); });
    });
    document.querySelectorAll(".sside-tab").forEach((b) => {
      b.addEventListener("click", () => setSideTab(b.dataset.t));
    });
    setSideTab(S.sideTab);
    // resize sidebar ngang
    try {
      const saved = parseInt(localStorage.getItem("yt_studio_side_w") || "", 10);
      if (saved >= 200 && saved <= 560) $("studioSide").style.width = saved + "px";
    } catch {}
    const rz = $("studioSideResizer");
    rz.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      rz.classList.add("on");
      const side = $("studioSide");
      const startX = e.clientX, startW = side.getBoundingClientRect().width;
      const mv = (ev) => {
        const w = Math.min(560, Math.max(200, Math.round(startW + (ev.clientX - startX))));
        side.style.width = w + "px";
      };
      const up = (ev) => {
        window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up);
        rz.classList.remove("on");
        try { localStorage.setItem("yt_studio_side_w", String(Math.round(side.getBoundingClientRect().width))); } catch {}
      };
      window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
    });
  }

  function refreshEmpty() {
    $("boardEmpty").classList.toggle("hidden", S.nodes.size > 0);
  }

  /* ---------- sidebar entities ---------- */
  function allEnts() {
    const out = [];
    try {
      const ent = Y().anState && Y().anState.result && Y().anState.result.entities;
      if (!ent) return out;
      if (Y().ensureCharacterIds) Y().ensureCharacterIds(Y().anState.result);
      if (ent.narrator && (ent.narrator.title || ent.narrator.description))
        out.push({ kind: "narrator", name: ent.narrator.title || "Người kể chuyện", description: ent.narrator.description || "" });
      (ent.characters || []).forEach((c) => out.push({ kind: "character", ...c }));
      (ent.places || []).forEach((p) => out.push({ kind: "place", ...p }));
      (ent.objects || []).forEach((o) => out.push({ kind: "object", ...o }));
    } catch {}
    return out;
  }
  /* ---------- scenes: chọn phân cảnh để dựng khung hình ---------- */
  function allScenes() {
    try {
      return (Y().anState && Y().anState.result && Y().anState.result.scenes) || [];
    } catch { return []; }
  }
  function snapshotScene(index) {
    const sc = allScenes().find((s) => s.index === index);
    if (!sc) return null;
    return {
      index: sc.index, summary: sc.summary || "", interaction: sc.interaction || "",
      dialogue: sc.dialogue || "", layout: sc.layout || "",
      voice_ids: sc.voice_ids || [], voice_range: sc.voice_range || "",
      entities: [...(sc.entities || [])],
      cast: (sc.cast || []).map((c) => ({
        name: c.name, kind: c.kind || "unknown", entity_id: c.entity_id || "",
        gender: c.gender || "", age: c.age || "",
        appearance: c.appearance || "", description: c.description || "",
      })),
    };
  }
  const SCENE_PRONOUNS = ["tôi", "tao", "mình", "tớ", "tui"];
  function sceneNameIncludes(longer, shorter) {
    if (!longer.includes(shorter)) return false;
    if (shorter.length >= 3) return true;
    // tên 2 ký tự (mẹ, bố, em...): chỉ khớp khi là tiền tố nguyên từ
    if (shorter.length === 2 && longer.startsWith(shorter)) {
      const rest = longer.slice(2);
      return rest === "" || rest[0] === " " || rest[0] === "-" || rest[0] === "_";
    }
    return false;
  }
  // Đối chiếu tên thực thể của cảnh với dữ liệu phân tích — mỗi tên ra 1 đối tượng đầy đủ
  // (giống backend _resolve_scene_cast). Không khớp thì giữ tên để user tự điền.
  function resolveSceneCast(scene) {
    const ent = (Y().anState && Y().anState.result && Y().anState.result.entities) || {};
    const norm = (s) => (s || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi");
    const pool = [];
    const n = ent.narrator;
    if (n && (n.title || n.description))
      pool.push({ name: n.title || "Người kể chuyện", kind: "narrator", title: "",
        appearance: "", personality: "", description: n.description || "" });
    for (const [kind, key] of [["character", "characters"], ["place", "places"], ["object", "objects"]])
      for (const e of (ent[key] || []))
        if (e && String(e.name || "").trim())
          pool.push({ name: e.name, kind, entity_id: e.entity_id || "", title: e.title || "",
            gender: e.gender || "", age: e.age || "",
            appearance: e.appearance || "", personality: e.personality || "",
            description: e.description || "", image: e.image || "" });
    const raws = (scene.entities && scene.entities.length ? scene.entities : (scene.cast || []).map((c) => c.name)).filter(Boolean);
    const seen = new Set(), out = [];
    for (const raw of raws) {
      const q = norm(raw);
      if (!q || seen.has(q)) continue;
      seen.add(q);
      let best = null;
      if (SCENE_PRONOUNS.includes(q)) best = pool.find((p) => p.kind === "narrator") || null;
      if (!best) best = pool.find((p) => norm(p.name) === q) || null;
      if (!best) {
        const cands = pool.filter((p) => {
          const pn = norm(p.name);
          return sceneNameIncludes(pn, q) || sceneNameIncludes(q, pn);
        });
        cands.sort((a, b) => norm(b.name).length - norm(a.name).length);
        best = cands[0] || null;
      }
      out.push(best ? { ...best } : { name: String(raw).trim(), kind: "unknown" });
    }
    return out;
  }
  function renderSceneList() {
    const box = $("stSceneList");
    if (!box) return;
    const list = allScenes();
    $("stScCount").textContent = list.length ? `(${list.length})` : "";
    if (!list.length) {
      box.innerHTML = '<div class="empty-note">Chạy PHÂN TÍCH trước.</div>';
      return;
    }
    box.innerHTML = "";
    list.forEach((s) => {
      const withImg = (s.cast || []).filter((c) =>
        ["character", "place", "object"].includes(c.kind) &&
        savedEntity({ kind: c.kind, name: c.name, entity_id: c.entity_id })?.image).length;
      const total = (s.cast || []).filter((c) => ["character", "place", "object"].includes(c.kind)).length;
      const d = document.createElement("div");
      d.className = "st-sc"; d.draggable = true;
      d.title = "Bấm để dựng cảnh này ra board (tự nối thành phần có ảnh)";
      d.innerHTML = (s.image ? `<img class="st-sc-image" src="${esc(s.image)}" alt="Cảnh ${s.index}" loading="lazy" />` : "") +
        `<b>CẢNH ${s.index}</b><span class="k">○ ${withImg}/${total} có ảnh${s.image ? " · đã gen" : ""}</span>` +
        `<p>${esc(s.summary || s.dialogue || "")}</p>` +
        `<button class="dl-btn build-scene">▣ DỰNG CẢNH</button>`;
      d.querySelector(".build-scene").onclick = (ev) => {
        ev.stopPropagation();
        const c = centerWorld();
        buildScenePackage(s.index, c.x - 120, c.y - 60);
      };
      d.addEventListener("dragstart", (ev) => ev.dataTransfer.setData("application/x-scene", String(s.index)));
      d.addEventListener("click", (ev) => {
        if (ev.target.closest(".build-scene")) return;
        const c = centerWorld();
        buildScenePackage(s.index, c.x - 120, c.y - 60);
      });
      box.appendChild(d);
    });
  }
  function refreshLists() {
    renderEnts($("stSearch") ? $("stSearch").value : "");
    renderSceneList();
  }
  function ready() { return S.loadPromise || Promise.resolve(); }
  async function loadBoard(vid) {
    try {
      const r = await fetch(api() + "/api/projects/" + vid);
      const p = await r.json();
      if (S.loadedVid !== vid || Y().state?.data?.video_id !== vid) return;
      if (r.ok) restore(p.studio || { nodes: [], edges: [] });
    } catch {}
  }
  async function buildScenePackage(index, x, y) {
    // Đợi board server tải xong trước khi dựng — tránh restore() xoá card vừa thêm
    const wantVid = (Y().state && Y().state.data && Y().state.data.video_id) || null;
    await ready();
    if (((Y().state && Y().state.data && Y().state.data.video_id) || null) !== wantVid) return null;
    const snap = snapshotScene(index);
    if (!snap) { toast("Chạy PHÂN TÍCH trước để có phân cảnh"); return null; }
    const sc = addNode("sc", x, y, {
      scene_index: snap.index, scene: snap, style: "anime", aspect: "16:9",
      extra: "", result: "", meta: "", fname: "",
      engine: ((window.YT && YT.settings && YT.settings.studio_engine) || "gemini"),
    });
    const wire = (fromId, fromPort, toPort) => {
      S.edges.push({ id: "e" + Date.now() + Math.floor(Math.random() * 999),
        from: { node: fromId, port: fromPort }, to: { node: sc.id, port: toPort },
        kind: fromPort === "desc" ? "desc" : "image" });
    };
    // 1) Mỗi đối tượng trong cảnh = 1 card mô tả riêng → đúng cổng tên cast_<i> của nó
    // (thứ tự theo cast phân tích; dữ liệu làm giàu từ resolve: tuyệt đối → từng phần → người kể)
    const resolved = resolveSceneCast(snap);
    const byName = new Map();
    resolved.forEach((m) => {
      const k = normName(m.name);
      if (k && !byName.has(k)) byName.set(k, m);
    });
    const snapList = (snap.cast && snap.cast.length ? snap.cast : []);
    const members = snapList.length
      ? snapList.map((s) => {
          const hit = byName.get(normName(s.name)) || null;
          return hit
            ? { ...hit, name: s.name || hit.name, kind: s.kind || hit.kind || "unknown" }
            : { name: s.name, kind: s.kind || "unknown", entity_id: s.entity_id || "",
                title: s.title || "", appearance: s.appearance || "", personality: s.personality || "",
                description: s.description || "" };
        })
      : resolved;
    let cy = y - 170;
    members.forEach((m, i) => {
      const card = addNode("char", x - 660, cy, {
        name: m.name, kind: m.kind || "unknown", entity_id: m.entity_id || "",
        title: m.title || "", gender: m.gender || "", age: m.age || "",
        appearance: m.appearance || "", personality: m.personality || "",
        description: m.description || "",
      });
      wire(card.id, "desc", snapList.length ? "cast_" + i : "cast");
      cy += 340;
    });
    // 2) Thoại / ngữ cảnh-tình huống-tương tác / bố cục = từng card Text riêng → voice / ctx / layout
    const texts = [];
    if ((snap.dialogue || "").trim())
      texts.push(["voice", `Thoại cảnh ${snap.index}` + (snap.voice_range ? ` · voice #${snap.voice_range}` : ""), snap.dialogue.trim()]);
    const ctxParts = [];
    if ((snap.summary || "").trim()) ctxParts.push(`NGỮ CẢNH: ${snap.summary.trim()}`);
    if ((snap.interaction || "").trim()) ctxParts.push(`TƯƠNG TÁC & HÀNH ĐỘNG: ${snap.interaction.trim()}`);
    if (ctxParts.length) texts.push(["ctx", `Ngữ cảnh cảnh ${snap.index}`, ctxParts.join("\n")]);
    if ((snap.layout || "").trim()) texts.push(["layout", `Bố cục cảnh ${snap.index}`, snap.layout.trim()]);
    let ty = y - 170;
    for (const [port, title, text] of texts) {
      const t = addNode("txt", x - 330, ty, { title, text });
      wire(t.id, "desc", port);
      ty += 200;
    }
    // 3) Thành phần nào đã có ảnh lưu → card ảnh + nối vào cổng ref
    let wired = 0, missing = 0, ry = y - 170;
    for (const m of members) {
      if (!["character", "place", "object"].includes(m.kind)) continue;
      if (!m.image) { missing++; continue; }
      const ref = addNode("ref", x + 300, ry, { img: m.image, label: `${m.name} (C${snap.index})` });
      wire(ref.id, "image", "ref");
      ry += 170; wired++;
    }
    drawWires(); queueSave();
    const names = members.map((m) => m.name).join(" · ").slice(0, 120);
    toast(`Đã dựng Cảnh ${snap.index}: ${members.length} đối tượng (${names}) + ${texts.length} text + ${wired} ảnh đã nối` +
      (missing ? ` · ${missing} chưa có ảnh — thêm card custom` : ""));
    return sc;
  }
  function buildScene(index) {
    const c = centerWorld();
    return buildScenePackage(index, c.x - 120, c.y - 60);
  }

  // Tabs sidebar Studio: Đối tượng / Phân cảnh / Module (nhớ tab đã chọn)
  try { S.sideTab = localStorage.getItem("yt_studio_side_tab") || "ents"; } catch { S.sideTab = "ents"; }
  if (!["ents", "scenes", "mods"].includes(S.sideTab)) S.sideTab = "ents";
  function setSideTab(t) {
    if (!["ents", "scenes", "mods"].includes(t)) return;
    S.sideTab = t;
    try { localStorage.setItem("yt_studio_side_tab", t); } catch {}
    document.querySelectorAll(".sside-tab").forEach((b) => b.classList.toggle("active", b.dataset.t === t));
    document.querySelectorAll(".sside-panel").forEach((p) => p.classList.toggle("hidden", p.dataset.t !== t));
  }

  S.entTab = S.entTab || "all";
  function entTabMatch(e) {
    if (S.entTab === "all") return true;
    if (S.entTab === "character") return e.kind === "character" || e.kind === "narrator";
    return e.kind === S.entTab;
  }
  function renderEnts(filter) {
    const box = $("stEntList");
    if (!box) return;
    document.querySelectorAll(".st-tab").forEach((t) => t.classList.toggle("active", t.dataset.k === S.entTab));
    const q = (filter || "").trim().toLowerCase();
    const list = allEnts().filter((e) => entTabMatch(e) && (!q || ((e.name || "") + " " + (e.appearance || "") + " " + (e.description || "")).toLowerCase().includes(q)));
    $("stEntCount").textContent = list.length ? `(${list.length})` : "";
    if (!list.length) {
      box.innerHTML = '<div class="empty-note">Chưa có đối tượng nào.<br>Chạy PHÂN TÍCH trước hoặc đổi tab / từ khoá.</div>';
      return;
    }
    box.innerHTML = "";
    const grid = document.createElement("div");
    grid.className = "st-ent-grid";
    list.forEach((e) => {
      const d = document.createElement("div");
      d.className = "st-ent"; d.draggable = true;
      d.title = `${e.name || "?"} — bấm để thêm card mô tả, kéo để thả vào board`;
      d.innerHTML = (e.image
        ? `<img class="st-ent-image" src="${esc(e.image)}" alt="${esc(e.name || "?")}" loading="lazy" />`
        : `<div class="st-ent-image empty">${e.kind === "place" ? "▲" : e.kind === "object" ? "◆" : "●"}</div>`) +
        `<b>${esc(e.name || "?")}</b><span class="k">${KIND_LABEL[e.kind] || e.kind}</span>` +
        (e.image ? `<button class="dl-btn use-character-ref">▣ ẢNH MẪU</button>` : "") +
        (["character", "place", "object"].includes(e.kind) ? `<button class="dl-btn use-library" title="Chọn ảnh cũ trong library cho đối tượng này">▣ LIBRARY</button>` : "");
      if (e.image) d.querySelector(".use-character-ref").onclick = (ev) => {
        ev.stopPropagation();
        const c = centerWorld();
        addNode("ref", c.x - 120, c.y - 60, { img: e.image, label: e.name });
      };
      const libBtn = d.querySelector(".use-library");
      if (libBtn) libBtn.onclick = async (ev) => {
        ev.stopPropagation();
        libBtn.disabled = true;
        try {
          const entity = await assignLibraryImage(e.kind, e.name, e.entity_id || "");
          if (entity) {
            renderEnts($("stSearch") ? $("stSearch").value : "");
            toast(`Đã gán ảnh library cho "${entity.name}"`);
          }
        } catch (err) { toast("Lỗi gán ảnh: " + (err.message || err)); }
        finally { libBtn.disabled = false; }
      };
      d.addEventListener("dragstart", (ev) => ev.dataTransfer.setData("application/x-ent", JSON.stringify(e)));
      d.addEventListener("click", (ev) => {
        if (ev.target.closest(".use-character-ref")) return;
        const c = centerWorld();
        addNode("char", c.x - 120, c.y - 60, characterData(e));
      });
      grid.appendChild(d);
    });
    box.appendChild(grid);
  }

  /* ---------- gen ---------- */
  function generationTarget(sourceNode, genType) {
    const ch = sourceNode.data;
    const entity = savedEntity(ch);
    if (entity) ch.entity_id = entity.entity_id;
    const kind = ["character", "place", "object"].includes(ch.kind) ? ch.kind : genCfgOf(genType).fallbackKind;
    return { video_id: Y().state?.data?.video_id || null, node_id: sourceNode.id,
      entity_id: entity?.entity_id || ch.entity_id || "", name: entity?.name || ch.name,
      kind, character: characterData(ch) };
  }
  async function saveToScene(genId, g, cfg) {
    const idx = parseInt(g.data.scene_index ?? (g.data.scene && g.data.scene.index), 10);
    if (!Number.isFinite(idx)) return toast("Chọn phân cảnh trên card trước khi lưu");
    if (!Y().saveSceneImage) return toast("Chức năng lưu ảnh cảnh chưa sẵn sàng — tải lại trang");
    const btn = nodeEl(genId).querySelector(".save-character");
    const genBtn = nodeEl(genId).querySelector(".gen-btn");
    genBtn.disabled = true;
    btn.disabled = true; btn.textContent = "◌ ĐANG LƯU…";
    try {
      const scene = await Y().saveSceneImage(
        { video_id: Y().state?.data?.video_id || null, scene_index: idx },
        g.data.result, { filename: g.data.fname || "", generation: g.data.meta || "" });
      g.data.result_target = { video_id: Y().state?.data?.video_id || null, kind: "scene", scene_index: scene.index };
      renderSceneList(); queueSave();
      toast(`Đã lưu ảnh vào Phân cảnh ${scene.index}`);
    } catch (e) { toast("Lỗi lưu ảnh cảnh: " + e.message); }
    finally {
      btn.disabled = false; btn.textContent = cfg.save;
      genBtn.disabled = false;
    }
  }
  async function saveToCharacter(genId) {
    const g = S.nodes.get(genId);
    if (!g?.data.result) return toast("Chưa có ảnh để lưu");
    const cfg = genCfgOf(g.type);
    if (g.type === "sc") return saveToScene(genId, g, cfg);
    const edge = findEdgeTo(genId, "desc");
    const source = edge && S.nodes.get(edge.from.node);
    // Ảnh gen mới giữ đích gốc, kể cả khi người dùng đã nối lại dây desc.
    const target = g.data.result_target || (source?.type === "char" ? generationTarget(source, g.type) : null);
    if (!target) return toast("Nối card mô tả vào cổng desc trước khi lưu ảnh cũ");
    const saveFn = Y().saveEntityImage || Y().saveCharacterImage;
    if (!saveFn) return toast("Chức năng lưu ảnh chưa sẵn sàng — tải lại trang");
    const btn = nodeEl(genId).querySelector(".save-character");
    const genBtn = nodeEl(genId).querySelector(".gen-btn");
    genBtn.disabled = true;
    btn.disabled = true; btn.textContent = "◌ ĐANG LƯU…";
    try {
      const entity = await saveFn(target, g.data.result, {
        filename: g.data.fname || "", generation: g.data.meta || "",
      });
      if (Y().state?.data?.video_id !== target.video_id || S.nodes.get(genId) !== g) return;
      g.data.result_target = { ...target, entity_id: entity.entity_id, name: entity.name };
      for (const node of S.nodes.values()) {
        if (node.type !== "char") continue;
        const linked = savedEntity(node.data);
        const sameManualSource = node.id === target.node_id && !node.data.entity_id &&
          (node.data.name || "").trim() === (target.name || "").trim() &&
          (node.data.kind || "character") === target.kind;
        if (sameManualSource || (linked?.entity_id === entity.entity_id && (node.data.kind || "character") === target.kind)) {
          node.data.entity_id = entity.entity_id;
          node.data.image = entity.image;
          renderNode(node);
        }
      }
      renderEnts($("stSearch").value); drawWires(); queueSave();
      toast(`Đã lưu ảnh vào “${entity.name}”`);
    } catch (e) { toast("Lỗi lưu ảnh: " + e.message); }
    finally {
      btn.disabled = false; btn.textContent = cfg.save;
      genBtn.disabled = false;
    }
  }
  function gemKey() {
    const s = (Y().settings || {}).gemini_api_key;
    if (s) return s.trim();
    try { return localStorage.getItem("yt_gem_key") || ""; } catch { return ""; }
  }
  async function runGen(genId) {
    const g = S.nodes.get(genId);
    if (!g) return;
    const el = nodeEl(genId);
    const eDesc = findEdgeTo(genId, "desc");
    const cfg = genCfgOf(g.type);
    const kind = cfg.kind;
    const isScene = g.type === "sc";
    if (!eDesc && !isScene) return toast("Nối Card mô tả → cổng desc của Gen trước");
    const src = eDesc ? nodeOutData(eDesc.from.node, eDesc.from.port) : null;
    if (eDesc && (!src || !src.data)) return toast("Card mô tả trống");
    const eRefs = S.edges.filter((e) => e.to.node === genId && e.to.port === "ref");
    const eRef = eRefs[0];
    const refImg = eRef ? nodeOutData(eRef.from.node, eRef.from.port) : null;
    // Card Bối cảnh / Phân cảnh: giữ thứ tự nối dây — ảnh đầu = chuẩn phong cách, ảnh sau = thành phần.
    // refLabels song song refImgs để prompt biết ảnh nào là đối tượng nào.
    const refOuts = eRefs.map((e) => ({ e, o: nodeOutData(e.from.node, e.from.port) }))
      .filter((x) => x.o && x.o.data);
    const refImgs = refOuts.map((x) => x.o.data);
    const refLabels = refOuts.map((x) => refLabelFor(x.e.from.node));
    if (g.data.style === "reference" && !(refImg && refImg.data)) {
      return toast(cfg.needRef);
    }
    const ch = { ...((src && src.data) || {}) };
    const srcNode = eDesc ? S.nodes.get(eDesc.from.node) : null;
    // Card Phân cảnh: snapshot dropdown làm nền; từng cổng đã nối dây GHI ĐÈ tương ứng —
    // cast (mỗi đối tượng 1 card) / voice (thoại) / ctx (ngữ cảnh) / layout (bố cục) / desc (custom)
    let scenePayload = null;
    if (isScene) {
      const wiresText = (port) => S.edges.filter((e) => e.to.node === genId && e.to.port === port)
        .map((e) => nodeTextOf(S.nodes.get(e.from.node))).filter(Boolean).join("\n");
      // cast: cổng thành viên cast_<i> ghi đè đúng vị trí trong cast phân tích;
      // cổng chung "cast" (cũ) giữ tương thích board cũ
      const snapCast = ((g.data.scene || {}).cast) || [];
      const memberNodes = snapCast.map((m, i) => {
        const e = S.edges.find((x) => x.to.node === genId && x.to.port === "cast_" + i);
        const n = e && S.nodes.get(e.from.node);
        return (n && (n.type === "char" || n.type === "txt")) ? n : null;
      });
      const legacyNodes = S.edges.filter((e) => e.to.node === genId && e.to.port === "cast")
        .map((e) => S.nodes.get(e.from.node)).filter((n) => n && (n.type === "char" || n.type === "txt"));
      const voiceText = wiresText("voice"), ctxText = wiresText("ctx"), layoutText = wiresText("layout");
      const custom = nodeTextOf(srcNode);
      scenePayload = { ...(g.data.scene || {}) };
      if (memberNodes.some(Boolean)) {
        // giữ nguyên thứ tự cast phân tích; cổng nào có dây thì lấy từ card, còn lại giữ snapshot
        scenePayload.cast = snapCast.map((m, i) => {
          const n = memberNodes[i];
          if (!n) return { name: m.name, kind: m.kind || "unknown", title: m.title || "",
            gender: m.gender || "", age: m.age || "",
            appearance: m.appearance || "", personality: m.personality || "",
            description: m.description || "" };
          return nodeToCast(n);
        });
        // dây cổng chung còn sót → thêm vào cuối
        legacyNodes.forEach((n) => { const c = nodeToCast(n); if (c) scenePayload.cast.push(c); });
      } else if (legacyNodes.length) {
        scenePayload.cast = legacyNodes.map(nodeToCast).filter(Boolean);
      }
      if (voiceText) scenePayload.dialogue = voiceText;
      if (ctxText) { scenePayload.summary = ctxText; scenePayload.interaction = ""; }
      if (layoutText) scenePayload.layout = layoutText;
      scenePayload.custom_direction = custom;
      const s = scenePayload;
      if (!String(s.summary || "").trim() && !String(s.interaction || "").trim() &&
          !String(s.dialogue || "").trim() && !(s.cast || []).length && !custom)
        return toast("Chọn phân cảnh trên card hoặc nối card vào các cổng cast/voice/ctx/layout");
    }
    const target = eDesc ? generationTarget(S.nodes.get(eDesc.from.node), g.type) : null;
    if ((g.data.engine || "gemini") === "chatgpt") {
      return runGenChatGPT(genId, el, ch, refImg, refImgs, refLabels, target, kind, scenePayload);
    }
    const key = gemKey();
    if (!key) return toast("Nhập Gemini API key ở tab VIẾT LẠI AI trước");
    const btn = el.querySelector(".gen-btn");
    const meta = el.querySelector(".gen-status");
    const saveBtn = el.querySelector(".save-character");
    saveBtn.disabled = true;
    btn.disabled = true; btn.textContent = "◌ ĐANG GEN…";
    meta.textContent = (kind === "background" || kind === "scene") && refImgs.length > 1
      ? `đang gen với ${refImgs.length} ảnh (1 phong cách + ${refImgs.length - 1} thành phần)…`
      : "đang gen bằng " + "gemini-image…";
    try {
      const res = await fetch(api() + "/api/studio/generate-character", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          video_id: Y().state && Y().state.data ? Y().state.data.video_id : null,
          character: { name: ch.name, title: ch.title, appearance: ch.appearance, personality: ch.personality, description: ch.description },
          scene: scenePayload,
          kind, style: g.data.style, aspect: g.data.aspect, extra_prompt: g.data.extra,
          ref_image: (refImg && refImg.data) ? refImg.data : null,
          ref_images: refImgs.length ? refImgs : null,
          ref_labels: refLabels.length ? refLabels : null,
          api_key: key,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || ("HTTP " + res.status));
      if (S.nodes.get(genId) !== g || (target && Y().state?.data?.video_id !== target.video_id)) return;
      g.data.result = "data:" + d.mime + ";base64," + d.image_b64;
      g.data.result_target = target;
      g.data.fname = d.file ? d.file.replace(/\.png$/, "") : ("char_" + Date.now());
      g.data.meta = `xong · ${d.model_used} · ${d.seconds}s · ${kind} · style=${g.data.style}`;
      const im = el.querySelector(".gen-out");
      im.src = g.data.result; im.classList.add("show");
      meta.textContent = g.data.meta;
      if (Y().log) Y().log(`studio gen · ${ch.name} · ${d.model_used} · ${d.seconds}s · ${kind} · style=${g.data.style}`, "ok");
      toast("Gen xong — " + (ch.name || "nhân vật"));
      queueSave();
    } catch (err) {
      const short = (err.message || "").length > 320
        ? (err.message || "").slice(0, 320) + "… (mở F12 → Network → response để xem full)"
        : err.message;
      meta.textContent = "lỗi: " + short;
      toast("Lỗi gen: " + err.message);
    } finally {
      btn.disabled = false; btn.textContent = "▸ GEN ẢNH";
      saveBtn.disabled = !g.data.result;
    }
  }

  /* ---------- gen qua ChatGPT web (job nền, poll) ---------- */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function runGenChatGPT(genId, el, ch, refImg, refImgs, refLabels, target, kind, scenePayload) {
    const g = S.nodes.get(genId);
    const btn = el.querySelector(".gen-btn");
    const meta = el.querySelector(".gen-status");
    const saveBtn = el.querySelector(".save-character");
    saveBtn.disabled = true;
    btn.disabled = true; btn.textContent = "◌ ĐANG GEN…";
    try {
      meta.textContent = ((kind === "background" || kind === "scene") && refImgs.length > 1)
        ? `gửi job ChatGPT (${refImgs.length} ảnh)…`
        : "gửi job ChatGPT…";
      const res = await fetch(api() + "/api/chatgpt/generate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          video_id: Y().state && Y().state.data ? Y().state.data.video_id : null,
          character: { name: ch.name, title: ch.title, appearance: ch.appearance, personality: ch.personality, description: ch.description },
          scene: scenePayload || null,
          kind: kind || "character",
          style: g.data.style, aspect: g.data.aspect, extra_prompt: g.data.extra,
          ref_image: (refImg && refImg.data) ? refImg.data : null,
          ref_images: refImgs.length ? refImgs : null,
          ref_labels: refLabels.length ? refLabels : null,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || ("HTTP " + res.status));
      // poll job (gen web mất 1-4 phút)
      const t0 = Date.now();
      for (;;) {
        await sleep(5000);
        const r2 = await fetch(api() + "/api/chatgpt/job/" + d.job_id);
        const j = await r2.json();
        if (!r2.ok) throw new Error(j.detail || ("HTTP " + r2.status));
        const els = Math.round((Date.now() - t0) / 1000);
        if (j.status === "done") {
          if (S.nodes.get(genId) !== g || (target && Y().state?.data?.video_id !== target.video_id)) return;
          g.data.result = "data:" + (j.mime || "image/png") + ";base64," + j.image_b64;
          g.data.result_target = target;
          g.data.fname = j.file ? j.file.replace(/\.png$/, "") : ("cg_" + Date.now());
          g.data.meta = `xong · chatgpt web · ${j.seconds || els}s · ${kind || "character"} · style=${g.data.style}`;
          const im = el.querySelector(".gen-out");
          im.src = g.data.result; im.classList.add("show");
          meta.textContent = g.data.meta;
          if (Y().log) Y().log(`studio gen · ${ch.name} · chatgpt · ${j.seconds || els}s · ${kind || "character"} · style=${g.data.style}`, "ok");
          toast("Gen xong — " + (ch.name || "nhân vật"));
          queueSave();
          break;
        }
        if (j.status === "error") throw new Error(j.error || "job lỗi");
        meta.textContent = `chatgpt: ${j.step || j.status} · ${els}s (cửa sổ Chrome đang chạy, đừng tắt)`;
        if (Date.now() - t0 > 8 * 60 * 1000) throw new Error("Quá 8 phút chưa xong — thử lại sau.");
      }
    } catch (err) {
      const hintCfg = /login|cg-server|401|409/i.test(err.message || "") ? " (vào ⚙ Cấu hình → ChatGPT web để login / kiểm tra cg-server)" : "";
      meta.textContent = ("lỗi: " + (err.message || "")).slice(0, 320) + hintCfg;
      toast("Lỗi gen ChatGPT: " + err.message + hintCfg);
    } finally {
      btn.disabled = false; btn.textContent = "▸ GEN ẢNH";
      saveBtn.disabled = !g.data.result;
    }
  }
  async function refreshCgStatus() {
    // Login ChatGPT đã chuyển sang trang Cấu hình — uỷ thác cho SettingsPage,
    // giữ fallback local để không vỡ nếu settings.js chưa load.
    if (window.SettingsPage && window.SettingsPage.refreshCgStatus) {
      return window.SettingsPage.refreshCgStatus();
    }
    const els = [$("cfgCgStatus"), $("cgStatus")].filter(Boolean);
    if (!els.length) return;
    const set = (t, ok) => els.forEach((el) => { el.textContent = t; el.classList.toggle("ok", !!ok); });
    try {
      const r = await fetch(api() + "/api/chatgpt/status");
      const d = await r.json();
      if (!d.installed) { set("chatgpt: chưa chạy cg-server", false); return; }
      if (d.login_running) { set("chatgpt: đang chờ login…", false); return; }
      if (d.logged_in) set("chatgpt: đã login ✓", true);
      else set("chatgpt: chưa login (vào ⚙ Cấu hình)", false);
    } catch { set("chatgpt: …", false); }
  }

  /* ---------- save / load ---------- */
  function serialize() {
    return {
      nodes: [...S.nodes.values()].map((n) => ({ id: n.id, type: n.type, x: n.x, y: n.y, data: n.data })),
      edges: S.edges.map((e) => ({ ...e })),
      seq: S.seq,
    };
  }
  function restore(data) {
    S.nodes.clear(); S.edges = []; layer().innerHTML = "";
    S.seq = (data && data.seq) || 1;
    (data.nodes || []).forEach((n) => { S.nodes.set(n.id, { ...n, data: { ...defaultData(n.type), ...(n.data || {}) } }); });
    // giữ seq không trùng
    let mx = 0;
    S.nodes.forEach((n) => { const m = parseInt((n.id || "n0").slice(1), 10); if (m > mx) mx = m; });
    S.seq = Math.max(S.seq, mx + 1);
    S.edges = (data.edges || []).filter((e) => S.nodes.has(e.from.node) && S.nodes.has(e.to.node));
    // board cũ (cổng cast chung) → chuyển dây sang cổng tên thành phần theo tên
    S.nodes.forEach((n) => { if (n.type === "sc") remapSceneEdges(n); });
    S.nodes.forEach(renderNode);
    refreshEmpty(); applyT();
  }
  function queueSave() { clearTimeout(S.saveT); S.saveT = setTimeout(() => saveBoard(false), 1200); }
  function reset() {
    clearTimeout(S.saveT); S.saveT = null;
    S.loadedVid = null; S.pending = null;
    S.pan = { x: 60, y: 40 }; S.zoom = 1;
    $("zoomReset").textContent = "100%";
    $("stProj").textContent = "chưa mở project";
    $("stSearch").value = "";
    S.entTab = "all";
    restore({ nodes: [], edges: [], seq: 1 });
    renderEnts("");
    renderSceneList();
  }
  async function saveBoard(loud) {
    try {
      const save = Y().apiSaveProject;
      if (!save || !Y().state || !Y().state.data) { if (loud) toast("Chưa mở project để lưu"); return; }
      await save({ studio: serialize() });
      if (loud) toast("Đã lưu board vào project");
    } catch (e) { if (loud) toast("Lỗi lưu: " + e.message); }
  }
  async function open() {
    const st = Y().state;
    const vid = st && st.data ? st.data.video_id : null;
    $("stProj").innerHTML = vid
      ? `<b>${esc(st.data.info ? st.data.info.title : vid)}</b>${esc(vid)} · kéo thả để dựng board`
      : "chưa mở project";
    renderEnts($("stSearch") ? $("stSearch").value : "");
    renderSceneList();
    refreshEmpty(); applyT(); refreshCgStatus();
    if (vid && vid !== S.loadedVid) {
      S.loadedVid = vid;
      const cur = loadBoard(vid);
      S.loadPromise = cur;
      cur.then(() => { if (S.loadPromise === cur) S.loadPromise = null; });
    }
  }

  document.addEventListener("DOMContentLoaded", bindBoard);
  if (document.readyState !== "loading") bindBoard();
  window.StudioBoard = { open, renderEnts, reset, renderSceneList, refreshLists, buildScene, buildScenePackage, snapshotScene, ready };
})();
