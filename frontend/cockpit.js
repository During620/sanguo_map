/* Independent Sanguo map workspace. Design reference: God's Eye View;
 * no upstream source, imagery, feeds, or provider integrations are bundled. */
const cockpit = { sheet: null, evidenceOpen: true, sceneCollapsed: false, theme: "paper", ready: false };

function applyAtlasMapTheme(map) {
  const layers = map._atlasBaseLayers;
  if (!layers) return;
  const night = document.documentElement.dataset.theme === "night";
  layers.countries.setStyle({color:night?"#4a5f66":"#b9ac92",fillColor:"#000",fillOpacity:0,weight:.7,opacity:night?.4:.75});
  layers.lakes.setStyle({color:night?"#3f6b78":"#a3b8ae",fillColor:night?"#16333c":"#cfdcd5",fillOpacity:night?.5:.85});
  layers.rivers.setStyle({color:night?"#3c6572":"#8fa9b5",weight:night?.7:.85,opacity:.8});
  if (layers.territory) layers.territory.setStyle(feature=>({stroke:false,fillColor:feature.properties.color||"#8b8b7a",fillOpacity:night?.4:.5}));
  if (layers.territoryEdge) layers.territoryEdge.setStyle(feature=>{
    const key=feature.properties.key||"";
    const line=(typeof TERRITORY_LINE!=="undefined"&&TERRITORY_LINE[key])||"#5c5c50";
    return {color:line,weight:1.4,opacity:.9,fill:false};
  });
  const level=map._adminBoundaryLevel;
  if (level) layers.adminGroup.eachLayer(layer=>layer.setStyle?.({color:night?"#4d6b75":"#9ea98f",weight:level==="province"?.8:level==="city"?.6:.45,opacity:night?.5:.7,fillOpacity:0}));
  // 主题会重置水系样式，这里把当前的栅格/矢量模式再套一次
  if (typeof setAtlasMode === "function") setAtlasMode(map, map._atlasMode || "raster");
}

function setAtlasTheme(theme, persist=true) {
  cockpit.theme = theme === "paper" ? "paper" : "night";
  document.documentElement.dataset.theme = cockpit.theme;
  document.querySelector('meta[name="theme-color"]').setAttribute("content",cockpit.theme==="night"?"#0c1922":"#f5f4ef");
  document.querySelectorAll("[data-atlas-theme]").forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.atlasTheme===cockpit.theme)));
  $("theme-toggle")?.setAttribute("aria-label",cockpit.theme==="night"?"切换宣纸主题":"切换墨色主题");
  if ($("theme-toggle")) $("theme-toggle").textContent=cockpit.theme==="night"?"☼":"☾";
  Object.values(state.maps).forEach(applyAtlasMapTheme);
  if(persist){try{localStorage.setItem("sanguo-atlas-theme",cockpit.theme);}catch(_){}}
}

function refreshCockpitPanels() {
  const mobile=matchMedia("(max-width: 780px)").matches;
  const scene=$("scene-panel"),evidence=$("overview-evidence"),dock=$("command-dock");
  if(!scene||!evidence||!dock)return;
  scene.hidden=mobile?cockpit.sheet!=="scene":false;
  evidence.hidden=mobile?cockpit.sheet!=="evidence":!cockpit.evidenceOpen;
  dock.hidden=mobile?cockpit.sheet!=="timeline":false;
  $("scene-panel-body").hidden=!mobile&&cockpit.sceneCollapsed;
  $("scene-collapse").setAttribute("aria-expanded",String(!cockpit.sceneCollapsed));
  $("scene-collapse").textContent=cockpit.sceneCollapsed?"＋":"−";
  $("scene-panel").classList.toggle("is-collapsed",!mobile&&cockpit.sceneCollapsed);
  $("evidence-toggle").setAttribute("aria-expanded",String(!evidence.hidden));
  document.querySelectorAll("[data-cockpit-sheet]").forEach(button=>button.setAttribute("aria-expanded",String(cockpit.sheet===button.dataset.cockpitSheet)));
  document.body.classList.toggle("cockpit-sheet-open",mobile&&Boolean(cockpit.sheet));
  document.body.classList.toggle("evidence-collapsed",!mobile&&!cockpit.evidenceOpen);
  if(cockpit.ready)requestAnimationFrame(drawOverviewMap);
}

function openCockpitEvidence() {
  cockpit.evidenceOpen=true;
  if(matchMedia("(max-width: 780px)").matches)cockpit.sheet="evidence";
  document.body.classList.remove("map-focus");
  $("map-focus").setAttribute("aria-pressed","false");
  $("map-focus").setAttribute("aria-label","专注地图");
  $("map-focus").title="专注地图 · F";
  refreshCockpitPanels();
}

function toggleMapFocus() {
  const active=document.body.classList.toggle("map-focus");
  $("map-focus").setAttribute("aria-pressed",String(active));
  $("map-focus").setAttribute("aria-label",active?"退出专注地图":"专注地图");
  $("map-focus").title=active?"退出专注地图 · F":"专注地图 · F";
  if(!active)refreshCockpitPanels();
  requestAnimationFrame(drawOverviewMap);
}

function updateCockpitNavigation() {
  document.body.classList.toggle("is-cockpit",state.page==="overview");
  if($("map-focus"))$("map-focus").setAttribute("aria-pressed",String(document.body.classList.contains("map-focus")));
  if(state.page!=="overview"){cockpit.sheet=null;document.body.classList.remove("cockpit-sheet-open");}
}

function renderQuickSearch() {
  const input=$("quick-search-input"),host=$("quick-search-results"),query=input.value.trim().toLowerCase();
  const actions=[];
  if(!query){
    for(const [name,label] of Object.entries(PAGE_LABELS))actions.push({type:"page",key:name,title:label,detail:"打开工作区",symbol:name==="people"?"route":name==="reader"?"book":"map"});
  } else {
    for(const person of state.people.filter(row=>`${row.canonical_name} ${(row.aliases||[]).join(" ")}`.toLowerCase().includes(query)).slice(0,6))actions.push({type:"person",key:person.character_id,title:person.canonical_name,detail:"人物 · 查看独立叙事轨迹",symbol:"route"});
    for(const place of state.places.filter(row=>row.historical_toponym.toLowerCase().includes(query)).slice(0,12)){
      const geo=geocodeByName(place.historical_toponym);
      actions.push({type:"place",key:place.historical_toponym,title:place.historical_toponym,detail:`地名 · ${STATUS_LABELS[geo?.geocode_status]||"尚未运行"}${geo?.geocode_status==="OK"?geo.matched_period==="modern"?" · 现代参照坐标":" · 历史库候选坐标":""}`,symbol:"pin"});
    }
    for(const chapter of state.chapters.filter(row=>`${String(row.source_ordinal).padStart(3,"0")} ${row.original_title}`.toLowerCase().includes(query)).slice(0,8))actions.push({type:"chapter",key:chapter.source_ordinal,title:chapter.original_title,detail:`原文序号 ${String(chapter.source_ordinal).padStart(3,"0")} · 阅读本章`,symbol:"book"});
  }
  $("quick-search-count").textContent=query?`${actions.length} 条可显示结果`:'快速前往';
  host.innerHTML=actions.length?actions.map((action,index)=>`<button class="quick-result" data-result-index="${index}">${icon(action.symbol)}<span><strong>${escapeHTML(action.title)}</strong><small>${escapeHTML(action.detail)}</small></span>${icon("arrow")}</button>`).join(""):`<div class="empty-state"><h3>没有找到这个线索</h3><p>可试试原文古地名、人物名或章节序号。</p></div>`;
  host.querySelectorAll("[data-result-index]").forEach(button=>button.addEventListener("click",()=>{
    const action=actions[Number(button.dataset.resultIndex)];$("quick-search-dialog").close();
    if(action.type==="page")showPage(action.key);
    if(action.type==="person"){showPage("people");$("track-person").value=action.key;trackPlayback.mode="single";drawTracks();}
    if(action.type==="chapter"){selectChapter(Number(action.key));showPage("reader");document.querySelector(".reader-toolbar").scrollIntoView({block:"start"});}
    if(action.type==="place")locateCockpitPlace(action.key);
  }));
}

function openQuickSearch() {
  if(!cockpit.ready){toast("本地数据仍在装载，请稍候");return;}
  const dialog=$("quick-search-dialog");
  if(!dialog.open)dialog.showModal();
  $("quick-search-input").value="";renderQuickSearch();$("quick-search-input").focus();
}

function locateCockpitPlace(name) {
  const geo=geocodeByName(name);if(!geo)return;
  showPage("overview");
  if(geo.geocode_status==="OK"&&geo.longitude!=null)state.maps.overview.setView([geo.latitude,geo.longitude],6,{animate:false});
  selectPlace(geo);openCockpitEvidence();
}

function setupCockpitShell() {
  const overview=$("page-overview"),world=document.createElement("div"),oldGrid=overview.querySelector(".overview-grid");
  world.id="cockpit-world";world.className="cockpit-world";
  const mapStage=overview.querySelector(".map-stage");
  world.append(mapStage);
  const oldHeading=overview.querySelector(".page-heading");oldHeading.remove();
  const scene=document.createElement("aside");scene.id="scene-panel";scene.className="scene-panel glass-panel";scene.dataset.mapObstacle="";
  scene.innerHTML=`<div class="cockpit-panel-head"><span>${icon("layers")} 图层与筛选</span><button id="scene-collapse" class="icon-button" aria-controls="scene-panel-body" aria-expanded="true" aria-label="收起或展开场景控制">−</button></div><div id="scene-panel-body"><p class="cockpit-section-label">原文概况</p><div id="scene-stats-slot"></div><div class="cockpit-section-heading"><span>事件筛选</span><span class="quiet-caption">随章节累计</span></div><div id="scene-filters-slot"></div><div class="cockpit-section-heading"><span>可视图层</span><span class="quiet-caption">本地数据</span></div><div class="cockpit-layers"><label><span><i class="legend-dot war-dot"></i>事件候选</span><input id="layer-events" type="checkbox" checked></label><label><span><i class="legend-dot place-dot"></i>历史库地名坐标</span><input id="layer-historic" type="checkbox" checked></label><label><span><i class="legend-dot modern-dot"></i>现代参照坐标</span><input id="layer-modern" type="checkbox" checked></label><div id="scene-label-slot"></div></div><div class="cockpit-section-heading"><span>三国疆域</span><span class="quiet-caption">250 年 · 示意</span></div><div class="cockpit-layers"><label><span><i class="legend-dot tk-wei"></i>疆域（随章节变化）</span><input id="layer-territory" type="checkbox" checked></label><label><span><i class="legend-dot tk-admin"></i>现代省界（2024）</span><input id="layer-admin" type="checkbox"></label></div><div class="cockpit-section-heading"><span>快速定位</span><span class="quiet-caption">原文地名</span></div><div id="scene-places" class="scene-places"></div><p class="scene-provenance">2024 现代行政界仅作方位参照。<br>历史含义与坐标身份仍需核验。</p></div>`;
  scene.querySelector("#scene-stats-slot").append($("overview-stats"));
  scene.querySelector("#scene-filters-slot").append(overview.querySelector(".map-controls"));
  scene.querySelector("#scene-label-slot").append(overview.querySelector(".label-toggle"));
  // Home reset belongs to the map toolbar, not to the filter group.
  const reset=scene.querySelector("#overview-reset");
  const evidence=overview.querySelector(".detail-panel");evidence.id="overview-evidence";evidence.dataset.mapObstacle="";
  const closeEvidence=document.createElement("button");closeEvidence.id="evidence-close";closeEvidence.className="icon-button";closeEvidence.setAttribute("aria-label","收起原文证据");closeEvidence.innerHTML=icon("close");evidence.querySelector(".panel-head").append(closeEvidence);
  const heading=document.createElement("div");heading.className="cockpit-heading";heading.dataset.mapObstacle="";
  heading.innerHTML=`<div><p class="eyebrow"><span class="live-dot"></span>以原文为线索</p><h1>三国演义时空地图<span>读原文，看地图</span></h1></div><div class="cockpit-map-actions"><button id="cockpit-search" class="secondary-button">${icon("search")} 检索 <kbd>/</kbd></button><button id="evidence-toggle" class="icon-button" aria-label="显示或收起原文证据" aria-controls="overview-evidence" aria-expanded="true" title="原文证据">${icon("file")}</button><button id="map-focus" class="icon-button" aria-label="专注地图" aria-pressed="false" title="专注地图 · F">${icon("focus")}</button><button id="map-fullscreen" class="icon-button" aria-label="全屏显示地图工作台" title="全屏">${icon("expand")}</button></div>`;
  heading.querySelector(".cockpit-map-actions").insertBefore(reset,heading.querySelector("#evidence-toggle"));
  const dock=document.createElement("div");dock.id="command-dock";dock.className="command-dock glass-panel";dock.dataset.mapObstacle="";
  dock.append(overview.querySelector(".timeline-control"));
  dock.insertAdjacentHTML("beforeend",`<div class="dock-display"><p class="cockpit-section-label">主题</p><div class="display-presets"><button data-atlas-theme="night" aria-pressed="true"><span>◒</span>墨色</button><button data-atlas-theme="paper" aria-pressed="false"><span>◯</span>宣纸</button></div><a href="#reader">${icon("book")} 阅读当前章 ${icon("arrow")}</a></div>`);
  const hud=document.createElement("div");hud.className="map-telemetry";hud.dataset.mapObstacle="";
  hud.innerHTML=`<span>视图中心 <b id="hud-center">—</b></span><span>缩放 <b id="hud-zoom">—</b><span class="hud-separator">/</span>第 <b id="hud-chapter">1</b> 章</span>`;
  const tabs=document.createElement("nav");tabs.className="cockpit-mobile-tabs";tabs.setAttribute("aria-label","地图工作台面板");
  tabs.innerHTML=`<button data-cockpit-sheet="scene" aria-controls="scene-panel" aria-expanded="false">${icon("layers")}<span>场景</span></button><button data-cockpit-sheet="timeline" aria-controls="command-dock" aria-expanded="false">${icon("route")}<span>时间轴</span></button><button data-cockpit-sheet="evidence" aria-controls="overview-evidence" aria-expanded="false">${icon("file")}<span>证据</span></button><button id="mobile-cockpit-search">${icon("search")}<span>检索</span></button>`;
  const pointLegend=document.createElement("div");pointLegend.id="point-legend";pointLegend.className="map-cartouche point-legend";pointLegend.dataset.mapObstacle="";
  pointLegend.innerHTML='<button class="legend-toggle" data-target="point-legend-body" aria-label="收起图例">−</button><div id="point-legend-body"><h4>点位</h4><div class="legend-rows" id="point-legend-rows"></div></div>';
  const cartouche=document.createElement("div");cartouche.id="map-cartouche";cartouche.className="map-cartouche";cartouche.dataset.mapObstacle="";cartouche.innerHTML='<button class="legend-toggle" data-target="cartouche-body" aria-label="收起图例">−</button><div id="cartouche-body"><h4>势力</h4><div id="cartouche-items"></div><p class="yr" id="cartouche-year"></p></div>';
  const era=document.createElement("div");era.id="era-strip";era.className="era-strip";era.dataset.mapObstacle="";
  era.innerHTML='<div class="era-body"><div class="era-track" id="era-track"><div class="era-bands" id="era-bands"></div><div class="era-handle" id="era-handle"><span id="era-handle-label">184 年</span></div></div><div class="era-ticks" id="era-ticks"></div></div><button id="era-toggle" class="era-toggle" aria-expanded="true" title="收起年表">年表</button>';
  world.append(heading,scene,evidence,hud,dock,tabs,cartouche,pointLegend,era);
  oldGrid.remove();overview.querySelector(".notice-bar")?.remove();overview.append(world);
  overview.classList.add("cockpit-page");
  document.querySelector(".map-inscription")?.remove();
  document.querySelector(".workspace-meta").insertAdjacentHTML("afterbegin",`<button id="global-search" class="global-search" aria-label="检索人物、地名与章节">${icon("search")}<span>检索人物、地名、章节</span><kbd>Ctrl K</kbd></button><button id="theme-toggle" class="icon-button" aria-label="切换宣纸主题" title="切换主题">☼</button>`);
  const sprite=document.querySelector(".icon-sprite defs");sprite.insertAdjacentHTML("beforeend",`<symbol id="icon-layers" viewBox="0 0 24 24"><path d="m12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5"/></symbol><symbol id="icon-focus" viewBox="0 0 24 24"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 12h8m-4-4v8"/></symbol><symbol id="icon-expand" viewBox="0 0 24 24"><path d="M8 3H3v5m18 0V3h-5M3 16v5h5m8 0h5v-5M3 3l6 6m12-6-6 6M3 21l6-6m12 6-6-6"/></symbol>`);
  document.body.insertAdjacentHTML("beforeend",`<dialog id="quick-search-dialog" class="quick-search-dialog" aria-labelledby="quick-search-title"><div class="quick-search-head"><div><p class="eyebrow">检索</p><h2 id="quick-search-title">寻找一条三国线索</h2></div><button id="quick-search-close" class="icon-button" aria-label="关闭快速检索">${icon("close")}</button></div><label class="quick-search-field">${icon("search")}<input id="quick-search-input" type="search" autocomplete="off" placeholder="人物、原文地名或章节序号…" aria-label="检索人物、地名或章节序号"></label><p id="quick-search-count" class="quick-search-count"></p><div id="quick-search-results" class="quick-search-results"></div><div class="quick-search-footer"><span>所有结果均来自本地原文与地名志</span><span><kbd>Esc</kbd> 关闭</span></div></dialog>`);
  $("scene-collapse").addEventListener("click",()=>{if(matchMedia("(max-width:780px)").matches)cockpit.sheet=null;else cockpit.sceneCollapsed=!cockpit.sceneCollapsed;refreshCockpitPanels();});
  $("evidence-close").addEventListener("click",()=>{cockpit.evidenceOpen=false;cockpit.sheet=null;refreshCockpitPanels();});
  $("evidence-toggle").addEventListener("click",()=>{if(matchMedia("(max-width:780px)").matches)cockpit.sheet=cockpit.sheet==="evidence"?null:"evidence";else cockpit.evidenceOpen=!cockpit.evidenceOpen;refreshCockpitPanels();});
  $("map-focus").addEventListener("click",toggleMapFocus);
  $("map-fullscreen").addEventListener("click",async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch(_){toast("此浏览器暂不支持全屏，可使用专注地图");}});
  document.addEventListener("fullscreenchange",()=>{$("map-fullscreen").setAttribute("aria-label",document.fullscreenElement?"退出全屏":"全屏显示地图工作台");setTimeout(()=>Object.values(state.maps).forEach(map=>map.invalidateSize()),80);});
  for(const id of ["cockpit-search","global-search","mobile-cockpit-search"])$(id).addEventListener("click",openQuickSearch);
  $("quick-search-close").addEventListener("click",()=>$("quick-search-dialog").close());
  $("quick-search-dialog").addEventListener("click",event=>{if(event.target===$("quick-search-dialog")){const r=event.target.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)event.target.close();}});
  $("quick-search-input").addEventListener("input",renderQuickSearch);
  $("quick-search-input").addEventListener("keydown",event=>{if(event.key==="ArrowDown"){$("quick-search-results").querySelector("button")?.focus();event.preventDefault();}});
  document.querySelectorAll("[data-cockpit-sheet]").forEach(button=>button.addEventListener("click",()=>{cockpit.sheet=cockpit.sheet===button.dataset.cockpitSheet?null:button.dataset.cockpitSheet;refreshCockpitPanels();}));
  document.querySelectorAll("[data-atlas-theme]").forEach(button=>button.addEventListener("click",()=>setAtlasTheme(button.dataset.atlasTheme)));
  $("theme-toggle").addEventListener("click",()=>setAtlasTheme(cockpit.theme==="night"?"paper":"night"));
  for(const id of ["layer-events","layer-historic","layer-modern"])$(id).addEventListener("change",()=>{if(cockpit.ready)drawOverviewMap();});
  $("layer-territory").addEventListener("change",()=>{
    const on=$("layer-territory").checked;
    for(const map of Object.values(state.maps)){
      const layer=map._atlasBaseLayers?.territory;
      if(!layer)continue;
      if(on)layer.addTo(map);else map.removeLayer(layer);
    }
  });
  $("layer-admin").addEventListener("change",()=>{
    const on=$("layer-admin").checked;
    for(const map of Object.values(state.maps))map.setAdminBoundaries?.(on);
  });
  document.addEventListener("keydown",event=>{
    const typing=event.target.closest("input,textarea,select,[contenteditable=true]");
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="k"){event.preventDefault();openQuickSearch();return;}
    if(!typing&&event.key==="/"){event.preventDefault();openQuickSearch();return;}
    if(event.key==="Escape"&&!$("quick-search-dialog").open){document.body.classList.remove("map-focus");cockpit.sheet=null;refreshCockpitPanels();updateCockpitNavigation();}
    if(!typing&&!event.ctrlKey&&!event.metaKey&&event.key.toLowerCase()==="f"&&state.page==="overview"&&!$("quick-search-dialog").open)toggleMapFocus();
  });
  matchMedia("(max-width:780px)").addEventListener("change",()=>{cockpit.sheet=null;refreshCockpitPanels();setTimeout(()=>Object.values(state.maps).forEach(map=>map.invalidateSize()),60);});
  try{setAtlasTheme(localStorage.getItem("sanguo-atlas-theme")||"paper",false);}catch(_){setAtlasTheme("paper",false);}
  refreshCockpitPanels();updateCockpitNavigation();
}

function cockpitReady() {
  if (typeof setupEraStrip === "function") setupEraStrip();
  if (typeof fillPointLegend === "function") fillPointLegend();
  if (typeof wireLegendToggles === "function") wireLegendToggles();
  cockpit.ready=true;
  const map=state.maps.overview;
  const telemetry=()=>{const center=map.getCenter();$("hud-center").textContent=`${Math.abs(center.lat).toFixed(3)}°${center.lat>=0?"N":"S"} ${Math.abs(center.lng).toFixed(3)}°${center.lng>=0?"E":"W"}`;$("hud-zoom").textContent=map.getZoom().toFixed(2);$("hud-chapter").textContent=String(state.selectedChapter);};
  map.on("moveend",telemetry);telemetry();
  $("chapter-range").addEventListener("input",telemetry);
  const observer=new MutationObserver(telemetry);observer.observe($("chapter-value"),{childList:true});
  const places=["洛阳","成都","襄阳","江夏"].map(name=>geocodeByName(name)).filter(row=>row?.geocode_status==="OK");
  $("scene-places").innerHTML=places.map(row=>`<button data-scene-place="${escapeHTML(row.historical_toponym)}" title="${row.matched_period==="modern"?"现代参照坐标，历史含义待核验":"历史库候选坐标"}">${escapeHTML(row.historical_toponym)} ${icon("arrow")}</button>`).join("");
  $("scene-places").querySelectorAll("[data-scene-place]").forEach(button=>button.addEventListener("click",()=>locateCockpitPlace(button.dataset.scenePlace)));
  document.querySelectorAll(".nav-item").forEach(button=>button.title=PAGE_LABELS[button.dataset.page]);
  refreshCockpitPanels();
}

// 数据是分阶段补进来的：后台数据到齐后，把依赖它的面板再刷一遍
function cockpitRefreshData() {
  if (typeof state === "undefined") return;
  if (state.timeline && typeof buildEraStrip === "function" && typeof syncEraStrip === "function") {
    buildEraStrip();
    syncEraStrip(chapterYear(state.selectedChapter));
  }
  const places = ["洛阳", "成都", "襄阳", "江夏"].map(name => geocodeByName(name)).filter(row => row?.geocode_status === "OK");
  const host = $("scene-places");
  if (host) {
    host.innerHTML = places.map(row => `<button data-scene-place="${escapeHTML(row.historical_toponym)}" title="${row.matched_period === "modern" ? "现代参照坐标，历史含义待核验" : "历史库候选坐标"}">${escapeHTML(row.historical_toponym)} ${icon("arrow")}</button>`).join("");
    host.querySelectorAll("[data-scene-place]").forEach(button => button.addEventListener("click", () => locateCockpitPlace(button.dataset.scenePlace)));
  }
  if (typeof fillPointLegend === "function") fillPointLegend();
}
document.addEventListener("DOMContentLoaded",setupCockpitShell);


/* ---------------- 三国年表（184–280） ---------------- */
const ERA_MIN = 184;
const ERA_MAX = 280;
const ERA_TICKS = [184, 190, 200, 208, 220, 229, 263, 280];

function eraSegments() {
  if (!state.timeline) return [];
  const map = new Map();
  for (const f of state.timeline.features) {
    const key = f.properties.from + "-" + f.properties.to;
    if (!map.has(key)) map.set(key, { from: f.properties.from, to: f.properties.to, colors: [], labels: [] });
    const seg = map.get(key);
    if (!seg.colors.includes(f.properties.color)) seg.colors.push(f.properties.color);
    seg.labels.push(f.properties.label);
  }
  return [...map.values()].sort((x, y) => x.from - y.from);
}

function eraPercent(year) {
  return Math.max(0, Math.min(100, (year - ERA_MIN) / (ERA_MAX - ERA_MIN) * 100));
}

function buildEraStrip() {
  const bands = document.getElementById("era-bands");
  const ticks = document.getElementById("era-ticks");
  if (!bands || !ticks) return;
  const segs = eraSegments();
  bands.innerHTML = segs.map(seg => {
    const left = eraPercent(seg.from);
    const right = eraPercent(seg.to + 1);
    const grad = seg.colors.length > 1
      ? "linear-gradient(90deg," + seg.colors.map((col, i) => col + " " + (i / seg.colors.length * 100) + "%," + col + " " + ((i + 1) / seg.colors.length * 100) + "%").join(",") + ")"
      : seg.colors[0];
    return '<i class="era-band" style="left:' + left + '%;width:' + Math.max(0.4, right - left) + '%;background:' + grad + '" title="' + seg.labels.join(" / ") + '"></i>';
  }).join("");
  ticks.innerHTML = ERA_TICKS.map(y => '<span style="left:' + eraPercent(y) + '%">' + y + "</span>").join("");

  const track = document.getElementById("era-track");
  const handle = document.getElementById("era-handle");
  if (!track || !handle || track.dataset.bound) return;
  track.dataset.bound = "1";
  const setFromEvent = ev => {
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const year = Math.round(ERA_MIN + ratio * (ERA_MAX - ERA_MIN));
    let best = 1, bestDiff = 1e9;
    for (let ch = 1; ch <= 119; ch++) {
      const diff = Math.abs(chapterYear(ch) - year);
      if (diff < bestDiff) { bestDiff = diff; best = ch; }
    }
    if (best !== state.selectedChapter) selectChapter(best);
    else syncEraStrip(year);
  };
  track.addEventListener("pointerdown", ev => {
    track.setPointerCapture(ev.pointerId);
    track.dataset.drag = "1";
    setFromEvent(ev);
  });
  track.addEventListener("pointermove", ev => { if (track.dataset.drag) setFromEvent(ev); });
  track.addEventListener("pointerup", ev => { track.dataset.drag = ""; track.releasePointerCapture?.(ev.pointerId); });
  track.addEventListener("pointercancel", () => { track.dataset.drag = ""; });
}

function syncEraStrip(year) {
  const handle = document.getElementById("era-handle");
  const label = document.getElementById("era-handle-label");
  if (!handle) return;
  const y = Number.isFinite(year) ? year : chapterYear(state.selectedChapter);
  handle.style.left = eraPercent(y) + "%";
  if (label) label.textContent = y + " 年";
}


function fillPointLegend() {
  const rows = document.getElementById("point-legend-rows");
  if (!rows) return;
  const labels = typeof EVENT_LABELS !== "undefined" ? EVENT_LABELS : {};
  const order = ["war", "movement", "politics", "alliance", "appointment", "death"];
  const eventRows = order.filter(k => labels[k]).map(k => {
    const tone = (typeof EVENT_COLORS !== "undefined" && EVENT_COLORS[k]) || ["#3b4a40", "#22302a"];
    const shape = k === "war" ? "dot dot-war" : "dot";
    return '<p class="row"><i class="' + shape + '" style="background:' + tone[0] + ';border-color:' + tone[1] + '"></i>' + labels[k] + "</p>";
  }).join("");
  rows.innerHTML = eventRows
    + '<p class="row"><i class="dot dot-ink" style="background:#3a3a30"></i>古地名</p>'
    + '<p class="row"><i class="dot dot-ring" style="background:#fbf4e4;border-color:#8a7554"></i>现代参照</p>';
}

function wireLegendToggles() {
  document.querySelectorAll(".legend-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      const body = document.getElementById(btn.dataset.target);
      if (!body) return;
      const hidden = body.classList.toggle("is-hidden");
      btn.textContent = hidden ? "+" : "−";
      btn.setAttribute("aria-label", hidden ? "展开图例" : "收起图例");
      btn.closest(".map-cartouche")?.classList.toggle("is-collapsed", hidden);
    });
  });
}

function setupEraStrip() {
  buildEraStrip();
  syncEraStrip(chapterYear(state.selectedChapter));
  const toggle = document.getElementById("era-toggle");
  const strip = document.getElementById("era-strip");
  toggle?.addEventListener("click", () => {
    const collapsed = strip.classList.toggle("collapsed");
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.textContent = collapsed ? "年表" : "收起";
  });
}
