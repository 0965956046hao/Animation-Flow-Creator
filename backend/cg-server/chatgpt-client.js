// Port từ yt-recent-videos/frontend/src/lib/chatgpt-client.ts sang JS thuần.
// puppeteer-core + Chrome thật + profile riêng + remote-debug để tái kết nối.
const fs = require("fs");
const os = require("os");
const path = require("path");

const CHATGPT_URL = process.env.CHATGPT_URL || "https://chatgpt.com/";
const CHATGPT_PORT = Number(process.env.CHATGPT_PORT || "9234");
const PROFILE_DIR =
  process.env.CHATGPT_PROFILE_DIR ||
  path.join(__dirname, "..", "data", "browser-profile");
const GENERATE_TIMEOUT_MS = Number(process.env.CHATGPT_GENERATE_TIMEOUT || "420000");

let puppeteer;
function api() {
  if (!puppeteer) puppeteer = require("puppeteer-core");
  return puppeteer;
}

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error("Không tìm thấy Google Chrome. Có thể đặt CHROME_PATH.");
  return found;
}

/** Reuse Chrome đang chạy hoặc mở profile riêng, visible để user login ChatGPT Plus. */
async function openChatGptBrowser() {
  const pp = api();
  try {
    const browser = await pp.connect({
      browserURL: `http://127.0.0.1:${CHATGPT_PORT}`,
      defaultViewport: null,
    });
    return { browser, persistent: true };
  } catch {
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
    const browser = await pp.launch({
      executablePath: chromePath(),
      headless: false,
      userDataDir: PROFILE_DIR,
      args: [
        "--disable-blink-features=AutomationControlled",
        `--remote-debugging-port=${CHATGPT_PORT}`,
      ],
      defaultViewport: null,
    });
    return { browser, persistent: false };
  }
}

/** Chỉ detach để Chrome profile tiếp tục sống và giữ login. */
async function detachBrowser(handle) {
  await handle.browser.disconnect();
}

/** Đóng Chrome automation sau khi đã lấy xong kết quả tạo ảnh. */
async function closeBrowser(handle) {
  await handle.browser.close();
}

const COMPOSER_SELECTORS = [
  "#prompt-textarea",
  'div[contenteditable="true"][data-placeholder]',
  'div.ProseMirror[contenteditable="true"]',
  '[contenteditable="true"][role="textbox"]',
];

async function findComposer(page) {
  for (const selector of COMPOSER_SELECTORS) {
    const element = await page.$(selector).catch(() => null);
    if (element) return element;
  }
  return null;
}

async function isLoggedIn(page) {
  const deadline = Date.now() + 35_000;
  while (Date.now() < deadline) {
    if (await findComposer(page)) return true;
    const hasProfile = await page.$('button[aria-label="Open profile menu"]').catch(() => null);
    if (hasProfile) return true;
    const hasLogin = await page
      .evaluate(() =>
        Array.from(document.querySelectorAll("a,button")).some((n) =>
          /log\s*in|sign\s*in/i.test((n.textContent || "").trim()),
        ),
      )
      .catch(() => false);
    if (hasLogin) return false;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function attachImage(page, imagePath, onStep) {
  const initialAttachmentCount = await page.$$eval(
    'button[aria-label^="Remove "]',
    (buttons) => buttons.length,
  );
  const deadline = Date.now() + 30_000;
  let input = null;
  while (Date.now() < deadline && !input) {
    input = await page
      .$(
        'input[type="file"][aria-label="Attach photos"]:not([disabled]), input[type="file"][aria-label="Attach photos or videos"]:not([disabled]), input[type="file"][accept*="image"]:not([disabled])',
      )
      .catch(() => null);
    if (!input) {
      const addButton = await page.$('button[aria-label="Add files and more"]');
      if (addButton) {
        const enabled = await addButton
          .evaluate((el) => !el.disabled && el.getAttribute("aria-disabled") !== "true")
          .catch(() => false);
        if (enabled) await addButton.click().catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (!input) throw new Error("Không tìm thấy input đính kèm ảnh của ChatGPT.");
  await input.uploadFile(imagePath);
  if (onStep) onStep("chờ preview ảnh ref…");
  const attached = await page
    .waitForFunction(
      (previousCount) =>
        document.querySelectorAll('button[aria-label^="Remove "]').length > previousCount,
      { timeout: 30_000, polling: 300 },
      initialAttachmentCount,
    )
    .then(() => true)
    .catch(() => false);
  if (!attached) {
    throw new Error("ChatGPT không hiển thị preview của ảnh gốc; prompt chưa được gửi.");
  }
}

async function submitPrompt(page, prompt) {
  const deadline = Date.now() + 30_000;
  let composer = await findComposer(page);
  while (!composer && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    composer = await findComposer(page);
  }
  if (!composer) throw new Error("Không tìm thấy ô chat ChatGPT.");
  await composer.click();
  await page.keyboard.down(process.platform === "darwin" ? "Meta" : "Control");
  await page.keyboard.press("a");
  await page.keyboard.up(process.platform === "darwin" ? "Meta" : "Control");
  await page.keyboard.press("Backspace");
  const oneLine = prompt.replace(/\s*\n+\s*/g, " ").trim();
  await page.keyboard.type(oneLine, { delay: 3 });

  const sendSelectors = [
    'button[data-testid="send-button"]',
    'button[aria-label="Send prompt"]',
    'button[aria-label="Send message"]',
    'button[aria-label="Send"]',
  ];
  const sendDeadline = Date.now() + 60_000;
  let sent = false;
  while (Date.now() < sendDeadline && !sent) {
    for (const selector of sendSelectors) {
      const button = await page.$(selector).catch(() => null);
      if (!button) continue;
      const enabled = await button
        .evaluate((el) => !el.disabled && el.getAttribute("aria-disabled") !== "true")
        .catch(() => false);
      if (!enabled) continue;
      await button.click();
      sent = true;
      break;
    }
    if (!sent) {
      sent = await page
        .evaluate(() => {
          const button = Array.from(document.querySelectorAll("button")).find((el) => {
            const label = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("data-testid") || ""} ${el.title || ""}`;
            return /send/i.test(label) && !el.disabled && el.getAttribute("aria-disabled") !== "true";
          });
          if (!button) return false;
          button.click();
          return true;
        })
        .catch(() => false);
    }
    if (!sent) await new Promise((r) => setTimeout(r, 500));
  }
  if (!sent) {
    throw new Error("Không tìm thấy nút Gửi của ChatGPT sau khi đã nhập prompt.");
  }

  const submitted = await page
    .waitForFunction(
      () => {
        const composer = document.querySelector(
          '#prompt-textarea, div.ProseMirror[contenteditable="true"], [contenteditable="true"][role="textbox"]',
        );
        const stopped = document.querySelector(
          'button[data-testid="stop-button"], button[aria-label*="Stop"]',
        );
        return Boolean(stopped) || !composer || !(composer.textContent || "").trim();
      },
      { timeout: 15_000, polling: 300 },
    )
    .then(() => true)
    .catch(() => false);
  if (!submitted) {
    throw new Error("Đã click Gửi nhưng ChatGPT chưa nhận prompt. Hãy thử lại.");
  }
}

async function extractGeneratedImage(page) {
  const handle = await page.waitForFunction(
    () => {
      const images = Array.from(document.querySelectorAll("img[alt]"));
      const img = images.reverse().find((el) => {
        const alt = (el.getAttribute("alt") || "").toLowerCase();
        const src = el.getAttribute("src") || "";
        return alt.startsWith("generated image") && el.complete && el.naturalWidth > 300 && Boolean(src);
      });
      return img?.src || null;
    },
    { timeout: GENERATE_TIMEOUT_MS, polling: 2000 },
  );
  const url = await handle.jsonValue();
  if (!url) return null;
  const base64 = await page.evaluate(async (src) => {
    const res = await fetch(src);
    if (!res.ok) return "";
    const bytes = new Uint8Array(await res.arrayBuffer());
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }, url);
  return base64 ? Buffer.from(base64, "base64") : null;
}

function profileExists() {
  try {
    return fs.existsSync(PROFILE_DIR) && fs.readdirSync(PROFILE_DIR).length > 0;
  } catch {
    return false;
  }
}

module.exports = {
  CHATGPT_URL,
  PROFILE_DIR,
  openChatGptBrowser,
  detachBrowser,
  closeBrowser,
  isLoggedIn,
  attachImage,
  submitPrompt,
  extractGeneratedImage,
  profileExists,
};
