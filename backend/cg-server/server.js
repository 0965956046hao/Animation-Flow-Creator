// Sidecar HTTP cho automation ChatGPT (puppeteer-core).
// FastAPI proxy tới đây để giữ nguyên contract /api/chatgpt/* cho frontend.
//   GET  /status  -> { installed, logged_in }
//   POST /login   -> mở Chrome cho user login tay (detach, không chờ)
//   POST /generate { prompt, ref_b64?, ref_b64_list?, video_id } -> { job_id } (409 nếu bận)
//     ref_b64_list: nhiều ảnh tham chiếu (card Bối cảnh) — đính kèm lần lượt theo thứ tự
//   GET  /job/:id -> { id, status, step, image_b64?, mime?, file?, seconds?, error? }
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const cg = require("./chatgpt-client");

const PORT = Number(process.env.CG_PORT || "8224");
const STUDIO_DIR = path.join(__dirname, "..", "data", "studio");
const TMP_DIR = path.join(os.tmpdir(), "yt-inspector-cg");

const jobs = new Map();

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 48 * 1024 * 1024) reject(new Error("Body quá lớn (>48MB)."));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error("JSON không hợp lệ."));
      }
    });
    req.on("error", reject);
  });
}

function busyJob() {
  for (const j of jobs.values()) {
    if (j.status === "queued" || j.status === "running") return j;
  }
  return null;
}

async function runJob(job) {
  const t0 = Date.now();
  let handle = null;
  let generated = false;
  let tmpRefs = [];
  try {
    job.status = "running";
    job.step = "mở Chrome…";
    const refList = Array.isArray(job.refB64List) && job.refB64List.length
      ? job.refB64List
      : (job.refB64 ? [job.refB64] : []);
    if (refList.length) {
      fs.mkdirSync(TMP_DIR, { recursive: true });
      refList.forEach((b64src, i) => {
        const p = path.join(TMP_DIR, `${job.id}_ref${i}.png`);
        const b64 = b64src.includes(",") ? b64src.split(",").slice(1).join(",") : b64src;
        fs.writeFileSync(p, Buffer.from(b64, "base64"));
        tmpRefs.push(p);
      });
    }
    handle = await cg.openChatGptBrowser();
    const pages = await handle.browser.pages();
    const page =
      pages.find((p) => (p.url() || "").includes("chatgpt.com")) ||
      (await handle.browser.newPage());
    await page.goto(cg.CHATGPT_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.bringToFront().catch(() => {});

    job.step = "kiểm tra login…";
    if (!(await cg.isLoggedIn(page))) {
      job.status = "error";
      job.step = "lỗi";
      job.error = "need_login: Chưa đăng nhập ChatGPT. Bấm ChatGPT login rồi thử lại.";
      await cg.detachBrowser(handle).catch(() => {});
      return;
    }

    if (tmpRefs.length) {
      for (let i = 0; i < tmpRefs.length; i++) {
        job.step = tmpRefs.length > 1 ? `upload ảnh tham chiếu ${i + 1}/${tmpRefs.length}…` : "upload ảnh ref…";
        await cg.attachImage(page, tmpRefs[i], (s) => {
          job.step = s;
        });
      }
    }
    job.step = "gửi prompt…";
    await cg.submitPrompt(page, job.prompt);
    job.step = "đang gen, chờ ảnh…";
    const image = await cg.extractGeneratedImage(page);
    if (!image) throw new Error("ChatGPT không trả về ảnh (hết quota, bị từ chối hoặc quá thời gian).");

    fs.mkdirSync(STUDIO_DIR, { recursive: true });
    fs.writeFileSync(path.join(STUDIO_DIR, job.file), image);
    generated = true;
    job.status = "done";
    job.step = "xong";
    job.image_b64 = image.toString("base64");
    job.mime = "image/png";
    job.seconds = Math.round((Date.now() - t0) / 100) / 10;
  } catch (e) {
    job.status = "error";
    job.step = "lỗi";
    job.error = String((e && e.message) || e).slice(0, 500);
    try {
      fs.mkdirSync(STUDIO_DIR, { recursive: true });
      const pages = handle ? await handle.browser.pages().catch(() => []) : [];
      const pg = (pages || []).find((p) => (p.url() || "").includes("chatgpt.com")) || pages[0];
      if (pg) await pg.screenshot({ path: path.join(STUDIO_DIR, `debug-${job.id}.png`) }).catch(() => {});
    } catch {}
  } finally {
    try {
      for (const p of tmpRefs) if (p && fs.existsSync(p)) fs.unlinkSync(p);
    } catch {}
    if (handle) {
      if (generated) await cg.closeBrowser(handle).catch(() => {});
      else await cg.detachBrowser(handle).catch(() => {});
    }
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/status") {
      return send(res, 200, { installed: true, logged_in: cg.profileExists() });
    }
    if (req.method === "POST" && url.pathname === "/login") {
      const handle = await cg.openChatGptBrowser();
      const pages = await handle.browser.pages();
      const page =
        pages.find((p) => (p.url() || "").includes("chatgpt.com")) ||
        (await handle.browser.newPage());
      await page.goto(cg.CHATGPT_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.bringToFront().catch(() => {});
      await cg.detachBrowser(handle).catch(() => {});
      return send(res, 200, {
        ok: true,
        msg: "Đã mở Chrome — đăng nhập ChatGPT trong 180s.",
      });
    }
    if (req.method === "POST" && url.pathname === "/generate") {
      const body = await readJson(req);
      const prompt = String(body.prompt || "").trim();
      if (!prompt) return send(res, 400, { detail: "Thiếu prompt." });
      const busy = busyJob();
      if (busy) return send(res, 409, { detail: "Đang có 1 job gen ChatGPT chạy rồi — đợi xong hãy gen tiếp." });
      const id = `${Date.now().toString(36)}${Math.floor(Math.random() * 999)}`;
      const vid = String(body.video_id || "nogroup").replace(/[^\w-]/g, "") || "nogroup";
      const refB64List = Array.isArray(body.ref_b64_list)
        ? body.ref_b64_list.filter(Boolean).slice(0, 6)
        : (body.ref_b64 ? [body.ref_b64] : []);
      const job = {
        id,
        status: "queued",
        step: "chờ chạy…",
        prompt,
        refB64List,
        file: `${vid}__cg_${id}.png`,
        created: Date.now(),
      };
      jobs.set(id, job);
      runJob(job);
      return send(res, 200, { ok: true, job_id: id });
    }
    const m = req.method === "GET" && url.pathname.match(/^\/job\/([\w-]+)$/);
    if (m) {
      const job = jobs.get(m[1]);
      if (!job) return send(res, 404, { detail: "Job không tồn tại." });
      const { refB64List, prompt, ...pub } = job;
      return send(res, 200, pub);
    }
    return send(res, 404, { detail: "Not found." });
  } catch (e) {
    return send(res, 500, { detail: String((e && e.message) || e).slice(0, 500) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`cg-server listening on http://127.0.0.1:${PORT}`);
});
