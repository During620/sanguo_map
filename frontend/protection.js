/* 数据保护面板：管理员入口 + 水印登记演示。
 *
 * 说明（重要）：本站是纯静态页面，所有代码都会下发到访客浏览器。
 * 这里的密钥校验只用于「把入口藏起来、防止误入」，不是真实的服务端鉴权，
 * 懂技术的人查看源码仍可绕过。真正的数据保护要靠后端接口 + 权限，等有服务器再接。
 */
const ADMIN_KEY_HASH = "791d5ee0fdb28652919002d9717738acedaa2239d9d05f945104913c272e805e";
const ADMIN_FLAG = "sanguo-admin";

const protection = { watermark: null, watermarkText: "", redraw: null };

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function isAdmin() {
  try { return sessionStorage.getItem(ADMIN_FLAG) === "1"; } catch { return false; }
}

function setAdmin(on) {
  try { if (on) sessionStorage.setItem(ADMIN_FLAG, "1"); else sessionStorage.removeItem(ADMIN_FLAG); } catch { /* 隐私模式下忽略 */ }
  document.documentElement.dataset.admin = on ? "on" : "off";
  for (const node of document.querySelectorAll(".admin-only")) node.hidden = !on;
  const page = $("page-protection");
  if (page) page.hidden = !on;
  const badge = $("admin-badge");
  if (badge) badge.hidden = !on;
  const entry = $("admin-entry");
  if (entry) entry.textContent = on ? "退出管理员" : "管理员入口";
  if (!on && state.page === "protection" && typeof switchPage === "function") switchPage("overview");
}

function openAdminLogin() {
  const dialog = $("admin-login");
  if (!dialog) return;
  $("admin-key").value = "";
  $("admin-error").hidden = true;
  dialog.showModal();
  setTimeout(() => $("admin-key").focus(), 30);
}

function setupAdmin() {
  setAdmin(isAdmin());

  $("admin-entry")?.addEventListener("click", () => {
    if (isAdmin()) setAdmin(false);
    else openAdminLogin();
  });
  $("admin-cancel")?.addEventListener("click", () => $("admin-login").close());
  $("admin-login-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const key = $("admin-key").value.trim();
    if (!key) return;
    let hash = "";
    try { hash = await sha256Hex(key); } catch { $("admin-error").textContent = "当前浏览器不支持密钥校验，请用 Chrome / Edge 打开。"; $("admin-error").hidden = false; return; }
    if (hash !== ADMIN_KEY_HASH) {
      $("admin-error").textContent = "密钥不对。";
      $("admin-error").hidden = false;
      $("admin-key").select();
      return;
    }
    setAdmin(true);
    $("admin-login").close();
    switchPage("protection");
  });

  setupWatermarkDemo();
  setupZeroWatermark();
}

/* —— 凸包分层零水印：登记值来自构建时，核验时用当前矢量数据重算 —— */
function renderWatermarkBits(container, bits) {
  if (!container) return;
  const frag = document.createDocumentFragment();
  for (const bit of bits) {
    const cell = document.createElement("i");
    cell.className = bit ? "on" : "off";
    cell.title = String(bit);
    frag.appendChild(cell);
  }
  container.textContent = "";
  container.appendChild(frag);
}

async function setupZeroWatermark() {
  if (!$("zw-source") || !window.ConvexWatermark) return;
  let baseline = null;
  try {
    baseline = await fetch("frontend/data/historical/watermark_baseline.json").then(response => response.json());
  } catch {
    $("zw-source").textContent = "登记值读取失败";
    return;
  }
  $("zw-source").textContent = baseline.source;
  $("zw-points").textContent = Number(baseline.points).toLocaleString("zh-CN");
  $("zw-layers").textContent = baseline.layers;
  $("zw-len").textContent = baseline.length;
  if ($("zw-length")) $("zw-length").textContent = `${baseline.length} bit`;
  $("zw-date").textContent = baseline.registeredAt;
  $("zw-hex").textContent = String(baseline.hex || "").slice(0, 16).toUpperCase();
  renderWatermarkBits($("zw-bits"), baseline.bits.split("").map(Number));

  $("zw-check")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    const output = $("zw-result");
    button.disabled = true;
    output.textContent = "正在读取矢量数据、重新剥离凸包…";
    try {
      const geo = await fetch("frontend/data/historical/three_kingdoms_250.geojson?v=3").then(response => response.json());
      const points = ConvexWatermark.extractPoints(geo);
      const started = performance.now();
      const fresh = ConvexWatermark.convexLayerWatermark(points);
      const elapsed = Math.round(performance.now() - started);
      const registered = baseline.bits.split("").map(Number);
      const nc = ConvexWatermark.normalizedCorrelation(registered, fresh.bits);
      const identical = fresh.bits.join("") === baseline.bits;
      output.textContent = `重新提取：${points.length} 个顶点、${fresh.layers} 层、${fresh.bits.length} 位，用时 ${elapsed} ms；`
        + `与登记值 NC = ${nc.toFixed(4)}。${identical ? "逐位一致，数据未被改动。" : "存在差异，数据可能已被修改。"}`;
    } catch (error) {
      output.textContent = `核验失败：${error.message}`;
    } finally {
      button.disabled = false;
    }
  });
}

/* —— 水印登记：把「单位编号 + 图幅号 + 日期」压到样图上，做成可追溯的可见水印 —— */
function drawWatermark() {
  const canvas = $("watermark-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  const unit = ($("watermark-unit")?.value || "展示单位").slice(0, 16);
  const sheet = ($("watermark-sheet")?.value || "G-6-52-24").slice(0, 20);
  const visible = $("watermark-visible")?.checked !== false;

  ctx.fillStyle = "#f3efe4";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(150,130,98,.22)";
  ctx.lineWidth = 1;
  for (let x = 40; x < width; x += 40) { ctx.beginPath(); ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, height); ctx.stroke(); }
  for (let y = 40; y < height; y += 40) { ctx.beginPath(); ctx.moveTo(0, y + .5); ctx.lineTo(width, y + .5); ctx.stroke(); }
  ctx.strokeStyle = "rgba(120,100,70,.5)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < 7; i += 1) {
    ctx.moveTo(20 + i * 90, 60 + Math.sin(i) * 30);
    ctx.lineTo(70 + i * 90, 200 + Math.cos(i * 1.7) * 40);
  }
  ctx.stroke();

  if (visible) {
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.rotate(-Math.PI / 7);
    ctx.font = "500 15px KaiTi, STKaiti, serif";
    ctx.fillStyle = "rgba(120,60,40,.16)";
    ctx.textAlign = "center";
    for (let row = -4; row <= 4; row += 1) {
      ctx.fillText(`${unit} · ${sheet} · 仅限授权使用`, 0, row * 44);
    }
    ctx.restore();
  }

  ctx.fillStyle = "rgba(70,60,50,.7)";
  ctx.font = "12px ui-monospace, Consolas, monospace";
  ctx.fillText(`${unit} / ${sheet} / ${new Date().toISOString().slice(0, 10)}`, 12, height - 12);

  protection.watermarkText = `${unit} · ${sheet}`;
  if ($("watermark-map-toggle")?.checked) applyMapWatermark();
  const note = $("watermark-note");
  if (note) note.textContent = visible
    ? `已叠加可见水印：${unit} · ${sheet} · 每次导出会写入使用单位与时间，泄漏后可据此追查。`
    : "可见水印已关闭；不可见校验串仍会写入瓦片像素（此处为演示，实际需服务端参与）。";
}

function xmlEscape(text) {
  return String(text).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

// 把同样的文字真的盖到总览地图上（只影响管理员自己的视图，不改数据、不出现在别人页面上）
function applyMapWatermark() {
  const mapEl = $("overview-map");
  if (!mapEl) return;
  let layer = mapEl.querySelector(".map-watermark-layer");
  if (!layer) {
    layer = document.createElement("div");
    layer.className = "map-watermark-layer";
    mapEl.appendChild(layer);
  }
  const unit = ($("watermark-unit")?.value || "演示单位").slice(0, 16);
  const sheet = ($("watermark-sheet")?.value || "G-6-52-24").slice(0, 20);
  const text = xmlEscape(`${unit} · ${sheet} · 仅限授权使用`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="380" height="210">`
    + `<text x="12" y="130" transform="rotate(-24 12 130)" font-size="15" fill="rgba(122,62,40,0.16)" `
    + `font-family="KaiTi,STKaiti,serif">${text}</text></svg>`;
  layer.style.backgroundImage = 'url("data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) + '")';
  layer.classList.add("on");
}

function removeMapWatermark() {
  const layer = $("overview-map")?.querySelector(".map-watermark-layer");
  if (layer) layer.classList.remove("on");
}

function setupWatermarkDemo() {
  for (const id of ["watermark-unit", "watermark-sheet"]) $(id)?.addEventListener("input", drawWatermark);
  $("watermark-visible")?.addEventListener("change", drawWatermark);
  $("watermark-map-toggle")?.addEventListener("change", event => {
    if (event.target.checked) applyMapWatermark();
    else removeMapWatermark();
  });
  drawWatermark();
}

document.addEventListener("DOMContentLoaded", setupAdmin);
