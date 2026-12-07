/* VGI（志愿地理信息）：地图上点一处 → 填一条带依据类型的修正建议 → 生成 GitHub Issue。
 *
 * 设计参照 OSM 的编辑流程，但把「提交」这一步交给 GitHub Issue 承载：
 *   用户提交(Issue) → 管理员审核(打标签/讨论) → 采纳后写入 data/contributions.json
 *   → 构建发布 → 地图上出现按依据类型着色的点。
 *
 * 依据类型是整条记录里最重要的字段：它不拦用户提交，但让看的人一眼知道这条靠不靠得住。
 */
const VGI_EVIDENCE = {
  official_history: { label: "正史记载", color: "#5c6b53", rank: 1 },
  gazetteer: { label: "地方志", color: "#5c6b53", rank: 1 },
  fieldwork: { label: "实地探访", color: "#3f6472", rank: 2 },
  speculation: { label: "个人推测", color: "#8a8a80", rank: 3 },
  web: { label: "网上看到的", color: "#8a8a80", rank: 3 }
};
const VGI_REPO = "https://github.com/during620/sanguo_map";
const vgi = { map: null, picking: false, point: null, layer: null };

function vgiEvidence(key) {
  return VGI_EVIDENCE[key] || VGI_EVIDENCE.speculation;
}

function renderContributions() {
  if (!vgi.map) return;
  if (!vgi.layer) vgi.layer = L.layerGroup().addTo(vgi.map);
  vgi.layer.clearLayers();
  const items = state.contributions || [];
  for (const item of items) {
    const evidence = vgiEvidence(item.evidence);
    const pending = item.status !== "accepted";
    const marker = L.circleMarker([item.lat, item.lon], {
      radius: pending ? 6 : 7,
      color: evidence.color,
      weight: pending ? 1.4 : 2,
      opacity: pending ? 0.75 : 0.95,
      fillColor: evidence.color,
      fillOpacity: pending ? 0.12 : 0.5,
      dashArray: pending ? "4 3" : null,
      className: "vgi-marker"
    }).addTo(vgi.layer);
    marker.bindPopup(vgiPopup(item, evidence, pending), { maxWidth: 320 });
    marker.bindTooltip(`${evidence.label} · ${item.title || ""}`, { direction: "top", className: "map-label vgi-label" });
  }
}

function openVgiDialog(latlng) {
  const dialog = $("vgi-dialog");
  if (!dialog) return;
  vgi.point = latlng;
  $("vgi-coord").textContent = `${latlng.lat.toFixed(4)}°N, ${latlng.lng.toFixed(4)}°E`;
  $("vgi-title").value = "";
  $("vgi-note").value = "";
  $("vgi-link").value = "";
  $("vgi-status").textContent = "";
  if (!$("vgi-evidence").value) $("vgi-evidence").value = "official_history";
  dialog.showModal();
  setTimeout(() => $("vgi-title").focus(), 40);
}

function buildVgiPayload() {
  const point = vgi.point || { lat: 0, lng: 0 };
  return {
    title: $("vgi-title").value.trim(),
    kind: $("vgi-kind").value,
    name: $("vgi-title").value.trim().slice(0, 40),
    evidence: $("vgi-evidence").value,
    note: $("vgi-note").value.trim(),
    link: $("vgi-link").value.trim(),
    lon: Number(point.lng.toFixed(5)),
    lat: Number(point.lat.toFixed(5)),
    submitted_by: "网页提交",
    time: new Date().toISOString()
  };
}

function buildVgiIssueUrl() {
  const title = $("vgi-title").value.trim() || "地图修正建议";
  const kind = $("vgi-kind").value;
  const evidenceKey = $("vgi-evidence").value;
  const evidence = vgiEvidence(evidenceKey);
  const note = $("vgi-note").value.trim();
  const link = $("vgi-link").value.trim();
  const point = vgi.point || { lat: 0, lng: 0 };
  const body = [
    `**修正对象**：${kind}`,
    `**位置**：${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`,
    `**依据类型**：${evidence.label}${VGI_EVIDENCE[evidenceKey] ? "" : "（未知类型）"}`,
    "",
    "**说明**",
    note || "（待补充）",
    "",
    link ? `**来源 / 图片**：${link}` : "",
    "",
    "---",
    "由网页「提交修正」生成。审核通过后会写入 data/contributions.json 并随站点发布。"
  ].filter(Boolean).join("\n");
  const params = new URLSearchParams({ title, body, labels: "VGI" });
  return `${VGI_REPO}/issues/new?${params.toString()}`;
}

function setupVgi(map) {
  vgi.map = map;
  renderContributions();

  const hud = map._hud;
  if (hud) {
    const button = L.DomUtil.create("button", "map-vgi-start", hud);
    button.type = "button";
    button.textContent = "＋ 提交修正";
    button.title = "在地图上点一处，提交带依据的修正建议";
    L.DomEvent.disableClickPropagation(button);
    button.addEventListener("click", () => {
      vgi.picking = !vgi.picking;
      button.classList.toggle("active", vgi.picking);
      map.getContainer().classList.toggle("is-picking", vgi.picking);
      if (!vgi.picking) button.blur();
    });
  }

  map.on("click", event => {
    if (!vgi.picking) return;
    vgi.picking = false;
    map.getContainer().classList.remove("is-picking");
    hud?.querySelector(".map-vgi-start")?.classList.remove("active");
    openVgiDialog(event.latlng);
  });

  $("vgi-cancel")?.addEventListener("click", () => $("vgi-dialog").close());

  $("vgi-download")?.addEventListener("click", () => {
    const payload = buildVgiPayload();
    if (!payload.title || !payload.note) {
      $("vgi-status").textContent = "标题和说明至少要填一个，不然别人看不懂这条修正。";
      return;
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `vgi-${(payload.title || "提交").replace(/[\\/:*?"<>|]/g, "").slice(0, 12)}-${Date.now()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
    $("vgi-status").textContent = "已下载提交文件，把它发给项目组（微信/邮件都行），审核后会出现在地图上。";
  });

  $("vgi-copy")?.addEventListener("click", async () => {
    const payload = buildVgiPayload();
    const evidence = vgiEvidence(payload.evidence).label;
    const text = [
      `【修正建议】${payload.title || "（未填标题）"}`,
      `位置：${payload.lat}, ${payload.lon}`,
      `对象：${payload.kind}`,
      `依据：${evidence}`,
      "",
      payload.note || "（未填说明）",
      payload.link ? `\n来源：${payload.link}` : ""
    ].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      $("vgi-status").textContent = "已复制，直接粘到微信或邮件里发给项目组即可。";
    } catch {
      $("vgi-status").textContent = "复制失败，请手动选中文本。";
    }
  });

  $("vgi-submit")?.addEventListener("click", () => {
    const url = buildVgiIssueUrl();
    $("vgi-status").textContent = "正在打开 GitHub…（国内网络可能打不开，打不开就用「下载提交文件」）";
    window.open(url, "_blank", "noopener");
  });
}

function vgiPopup(item, evidence, pending) {
  const box = document.createElement("div");
  box.className = "vgi-popup";
  const head = document.createElement("strong");
  head.textContent = item.title || item.target?.name || "贡献";
  box.append(head);
  const meta = document.createElement("div");
  meta.className = "vgi-popup-meta";
  meta.textContent = `${evidence.label} · ${pending ? "待审" : "已采纳"}${item.submitted_at ? " · " + item.submitted_at : ""}`;
  box.append(meta);
  const note = document.createElement("p");
  note.textContent = item.note || "";
  box.append(note);
  const foot = document.createElement("small");
  foot.textContent = `提交者：${item.submitted_by || "匿名"}${item.review?.commit && item.review.commit !== "example" ? ` · 采纳提交 ${item.review.commit}` : ""}`;
  box.append(foot);
  return box;
}
