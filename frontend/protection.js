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

/* —— 水印登记：把「单位编号 + 图幅号 + 日期」压到一张真实的三国地图上 —— */
const wmAssets = { terrain: null, geo: null, ready: false, loading: null };
const WM_KINGDOM_COLORS = { "Cao Wei": "#c9b183", "Shu Han": "#b25b4a", "Eastern Wu": "#5d7e5a" };
const WM_BOUNDS = { west: 50.625, east: 157.5, south: 5.615985819155334, north: 58.813741715707806 };

function wmMercY(lat) { return Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)); }

function wmProject(lon, lat, w, h) {
  const x = ((lon - WM_BOUNDS.west) / (WM_BOUNDS.east - WM_BOUNDS.west)) * w;
  const y0 = wmMercY(WM_BOUNDS.north), y1 = wmMercY(WM_BOUNDS.south);
  const y = ((y0 - wmMercY(lat)) / (y0 - y1)) * h;
  return [x, y];
}

async function loadWmAssets() {
  if (wmAssets.loading) return wmAssets.loading;
  wmAssets.loading = (async () => {
    const img = new Image();
    img.src = "frontend/data/historical/terrain_china.jpg";
    try { await img.decode(); } catch { /* 图片失败就退回纯色底 */ }
    wmAssets.terrain = img;
    try {
      wmAssets.geo = await fetch("frontend/data/historical/three_kingdoms_250.geojson?v=3").then(r => r.json());
    } catch { wmAssets.geo = null; }
    wmAssets.ready = true;
  })();
  return wmAssets.loading;
}

function wmDrawPolygon(ctx, rings, w, h) {
  ctx.beginPath();
  for (const ring of rings) {
    ring.forEach(([lon, lat], index) => {
      const [x, y] = wmProject(lon, lat, w, h);
      if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
}

function wmDrawLine(ctx, line, w, h) {
  ctx.beginPath();
  line.forEach(([lon, lat], index) => {
    const [x, y] = wmProject(lon, lat, w, h);
    if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

function wmEachRing(geometry, fn) {
  if (!geometry) return;
  if (geometry.type === "Polygon") fn(geometry.coordinates);
  else if (geometry.type === "MultiPolygon") geometry.coordinates.forEach(fn);
}

function wmEachLine(geometry, fn) {
  if (!geometry) return;
  if (geometry.type === "LineString") fn(geometry.coordinates);
  else if (geometry.type === "MultiLineString") geometry.coordinates.forEach(fn);
}

function drawWatermark() {
  const canvas = $("watermark-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const k = w / 640;   // 画布按 1280 输出，字号线宽跟着放大
  const unit = ($("watermark-unit")?.value || "演示单位").slice(0, 16);
  const sheet = ($("watermark-sheet")?.value || "G-6-52-24").slice(0, 20);
  const visible = $("watermark-visible")?.checked !== false;

  const paint = () => {
    // 1. 地形底图
    if (wmAssets.terrain && wmAssets.terrain.complete && wmAssets.terrain.naturalWidth) {
      ctx.drawImage(wmAssets.terrain, 0, 0, w, h);
    } else {
      ctx.fillStyle = "#f0ece0";
      ctx.fillRect(0, 0, w, h);
    }

    // 2. 湖泊、河流
    const world = (typeof state !== "undefined" && state.basemap) || {};
    ctx.fillStyle = "rgba(196,214,206,.9)";
    ctx.strokeStyle = "rgba(120,150,160,.85)";
    ctx.lineWidth = Math.max(1, k);
    if (world.lakes) for (const f of world.lakes.features || []) wmEachRing(f.geometry, rings => { wmDrawPolygon(ctx, rings, w, h); ctx.fill(); });
    if (world.rivers) for (const f of world.rivers.features || []) wmEachLine(f.geometry, line => wmDrawLine(ctx, line, w, h));

    // 3. 三国疆域（250 年）
    if (wmAssets.geo) {
      for (const f of wmAssets.geo.features || []) {
        const color = WM_KINGDOM_COLORS[f.properties?.name_en] || f.properties?.color || "#8b8b7a";
        wmEachRing(f.geometry, rings => {
          wmDrawPolygon(ctx, rings, w, h);
          ctx.fillStyle = color + "8c";
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.6 * k;
          ctx.stroke();
        });
        // 国名标在最大环的形心上
        let bestArea = 0, label = null;
        wmEachRing(f.geometry, rings => {
          for (const ring of rings) {
            let cross = 0, cx = 0, cy = 0;
            for (let i = 0; i < ring.length - 1; i += 1) {
              const [x1, y1] = wmProject(ring[i][0], ring[i][1], w, h);
              const [x2, y2] = wmProject(ring[i + 1][0], ring[i + 1][1], w, h);
              const c = x1 * y2 - x2 * y1;
              cross += c; cx += (x1 + x2) * c; cy += (y1 + y2) * c;
            }
            const area = Math.abs(cross / 2);
            if (area > bestArea && cross !== 0) {
              bestArea = area;
              label = [cx / (3 * cross), cy / (3 * cross)];
            }
          }
        });
        if (label) {
          ctx.font = `600 ${16 * k}px KaiTi, STKaiti, serif`;
          ctx.fillStyle = "rgba(60,50,38,.75)";
          ctx.textAlign = "center";
          ctx.fillText(f.properties?.name || "", label[0], label[1]);
          ctx.textAlign = "left";
        }
      }
    }

    // 4. 经纬网
    ctx.strokeStyle = "rgba(140,118,84,.25)";
    ctx.fillStyle = "rgba(122,98,66,.65)";
    ctx.lineWidth = Math.max(1, k);
    ctx.font = `${10 * k}px KaiTi, STKaiti, serif`;
    for (let lon = 60; lon <= 150; lon += 10) {
      const [x] = wmProject(lon, 35, w, h);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      ctx.fillText(lon + "°E", x + 3 * k, 12 * k);
    }
    for (let lat = 15; lat <= 55; lat += 10) {
      const [, y] = wmProject(110, lat, w, h);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      ctx.fillText(lat + "°N", 4 * k, y - 3 * k);
    }

    // 5. 可见水印
    if (visible) {
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate(-Math.PI / 7);
      ctx.font = `500 ${15 * k}px KaiTi, STKaiti, serif`;
      ctx.fillStyle = "rgba(120,60,40,.16)";
      ctx.textAlign = "center";
      for (let row = -5; row <= 5; row += 1) {
        ctx.fillText(`${unit} · ${sheet} · 仅限授权使用`, 0, row * 44 * k);
      }
      ctx.restore();
    }

    ctx.fillStyle = "rgba(70,60,50,.72)";
    ctx.font = `${12 * k}px ui-monospace, Consolas, monospace`;
    ctx.fillText(`${unit} / ${sheet} / ${new Date().toISOString().slice(0, 10)}`, 12 * k, h - 12 * k);

    protection.watermarkText = `${unit} · ${sheet}`;
    if ($("watermark-map-toggle")?.checked) applyMapWatermark();
    const note = $("watermark-note");
    if (note) note.textContent = visible
      ? `样图上已叠加 ${unit} · ${sheet} 的可见水印；实际分发时按同一规则逐瓦片合成。`
      : "可见水印已关闭。";
  };

  paint();
  if (!wmAssets.ready) loadWmAssets().then(() => drawWatermark());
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
