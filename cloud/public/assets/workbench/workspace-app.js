import {
	bindSettingsPopover,
	distance3D,
	escapeHtml,
	fetchCloudHealth,
	formatDistance,
	getCustomNames,
	getLang,
	getPrefs,
	icon,
	pickText,
	renderCloudVerifyCard,
	savePrefs,
	setLang,
	t,
} from "./i18n.js";
import { WorkspaceSplatViewer } from "./workspace-viewer.js?v=7";

const lang = getLang();
document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
document.title = lang === "en"
	? "SplatSafe — 3D Spatial Workspace"
	: "SplatSafe（燧境）— 3D 空间工作区";

const el = (id) => document.getElementById(id);
const sp = new URLSearchParams(window.location.search);
const requestedSceneId = sp.get("scene") || "";

const state = {
	scene: null,
	viewer: null,
	selectedItemId: null,
	semanticOn: false,
	wireframeOn: false,
	linksOn: true,
	inspectorOpen: true,
	cloudStatus: null,
	reticleEls: new Map(),
	lineEls: [],
	toastTimer: null,
};

const TONE = {
	hazard: { border: "border-fire-hi", boxBorder: "border-primary", dot: "bg-primary", dotHex: "#ff561f", text: "text-primary" },
	heat: { border: "border-secondary", boxBorder: "border-secondary", dot: "bg-secondary", dotHex: "#feab3e", text: "text-secondary" },
	safe: { border: "border-safe", boxBorder: "border-safe", dot: "bg-safe", dotHex: "#34d399", text: "text-safe" },
	nominal: { border: "border-tertiary", boxBorder: "border-tertiary", dot: "bg-tertiary", dotHex: "#7dd3fc", text: "text-tertiary" },
};

function showToast(text) {
	const toast = el("wsToast");
	toast.textContent = text;
	toast.hidden = false;
	clearTimeout(state.toastTimer);
	state.toastTimer = setTimeout(() => { toast.hidden = true; }, 2600);
}

function setLoader(visible, text = "", pct = 0) {
	const loader = el("wsLoader");
	loader.hidden = !visible;
	if (visible) {
		el("wsLoaderText").textContent = text;
		el("wsLoaderBar").style.width = `${Math.max(4, Math.min(100, Math.round(pct * 100)))}%`;
	}
}

function applyStaticUi() {
	el("btnBack").href = `./workbench.html?lang=${lang}`;
	el("btnBack").innerHTML = icon("arrowLeft", 20);
	el("btnBack").setAttribute("aria-label", t("backToWorkbench", lang));

	el("btnWsInspector").innerHTML = icon("layers", 18);
	el("btnWsInspector").setAttribute("aria-label", t("toggleInspector", lang));

	el("btnWsSettings").innerHTML = icon("sliders", 18);
	el("btnWsSettings").setAttribute("aria-label", t("settings", lang));

	el("wsInsIcon").innerHTML = icon("focus", 18);
	el("wsInsTitle").textContent = t("itemsTitle", lang);

	const wireTool = (btnId, tipId, iconName, labelKey) => {
		const txt = t(labelKey, lang);
		el(btnId).innerHTML = icon(iconName, 20);
		el(btnId).setAttribute("aria-label", txt);
		el(tipId).textContent = txt;
	};
	wireTool("toolSemantic", "tipSemantic", "bolt", "toolSemantic");
	wireTool("toolWireframe", "tipWireframe", "wireframe", "toolWireframe");
	wireTool("toolLinks", "tipLinks", "links", "toolLinks");
	wireTool("toolReset", "tipReset", "reset", "toolReset");
	wireTool("toolShare", "tipShare", "share", "toolShare");

	// Compact Settings popover copy
	el("settingsTitle").textContent = t("settingsTitle", lang);
	el("settingsGuestBadge").textContent = t("settingsGuestBadge", lang);
	el("btnCloseSettings").innerHTML = icon("close", 18);
	el("btnCloseSettings").setAttribute("aria-label", t("close", lang));
	el("prefLangLabel").innerHTML = `${icon("translate", 18)}<span>${escapeHtml(t("prefLang", lang))}</span>`;
	el("prefQualityLabel").innerHTML = `${icon("sparkle", 18)}<span>${escapeHtml(t("prefQuality", lang))}</span>`;
	el("prefUnitLabel").innerHTML = `${icon("ruler", 18)}<span>${escapeHtml(t("prefUnit", lang))}</span>`;
	el("prefQualityEco").textContent = t("prefEco", lang);
	el("prefQualityHd").textContent = t("prefHd", lang);
	el("prefUnitM").textContent = t("prefMeter", lang);
	el("prefUnitCm").textContent = t("prefCm", lang);

	el("webglFallbackText").textContent = t("webglErr", lang);
	el("webglBackLink").textContent = t("backToWorkbench", lang);

	syncPrefButtons();
	syncToolbarAria();
	renderCloudVerifyCard(el("settingsCloudCard"), state.cloudStatus, lang);
}

function initToolbarA11y() {
	const bar = el("wsToolbar");
	if (!("focusGroup" in HTMLElement.prototype)) {
		const items = Array.from(bar.querySelectorAll("button"));
		items.forEach((b, i) => { b.tabIndex = i ? -1 : 0; });
		bar.addEventListener("focusin", ({ target }) => {
			if (items.includes(target)) {
				items.forEach((b) => { b.tabIndex = b === target ? 0 : -1; });
			}
		});
		bar.addEventListener("keydown", (e) => {
			const idx = items.indexOf(document.activeElement);
			if (idx === -1) return;
			const rtl = getComputedStyle(bar).direction === "rtl";
			let nextIdx = -1;
			if (e.key === "ArrowRight") nextIdx = (idx + (rtl ? -1 : 1) + items.length) % items.length;
			else if (e.key === "ArrowLeft") nextIdx = (idx + (rtl ? 1 : -1) + items.length) % items.length;
			else if (e.key === "Home") nextIdx = 0;
			else if (e.key === "End") nextIdx = items.length - 1;
			if (nextIdx >= 0) {
				e.preventDefault();
				items[nextIdx].focus();
			}
		});
	}
}

function syncPrefButtons() {
	const prefs = getPrefs();
	el("prefLangZh").setAttribute("aria-pressed", lang === "zh" ? "true" : "false");
	el("prefLangEn").setAttribute("aria-pressed", lang === "en" ? "true" : "false");
	el("prefQualityEco").setAttribute("aria-pressed", prefs.quality === "eco" ? "true" : "false");
	el("prefQualityHd").setAttribute("aria-pressed", prefs.quality === "hd" ? "true" : "false");
	el("prefUnitM").setAttribute("aria-pressed", prefs.unit === "m" ? "true" : "false");
	el("prefUnitCm").setAttribute("aria-pressed", prefs.unit === "cm" ? "true" : "false");
}

function syncToolbarAria() {
	const semSupported = Boolean(state.scene?.semanticSupported);
	const semBtn = el("toolSemantic");
	semBtn.setAttribute("aria-disabled", semSupported ? "false" : "true");
	semBtn.setAttribute("aria-pressed", semSupported && state.semanticOn ? "true" : "false");
	el("tipSemantic").textContent = semSupported ? t("toolSemantic", lang) : t("toolSemanticDisabled", lang);
	el("toolWireframe").setAttribute("aria-pressed", state.wireframeOn ? "true" : "false");
	el("toolLinks").setAttribute("aria-pressed", state.linksOn ? "true" : "false");
	el("wsLinksSvg").style.opacity = state.linksOn ? "0.9" : "0";
}

function itemSubtitle(item) {
	const loc = pickText(item.location, lang);
	const prefs = getPrefs();
	const calibrated = Boolean(state.scene?.calibrated);
	if (calibrated) {
		if (Number.isFinite(item.refDistMeters)) {
			return `${loc} · ${formatDistance(item.refDistMeters, true, prefs.unit, lang)}`;
		}
		const rel = (state.scene?.relations || []).find((r) => r.from === item.id || r.to === item.id);
		if (rel) {
			const otherId = rel.from === item.id ? rel.to : rel.from;
			const other = (state.scene?.items || []).find((x) => x.id === otherId);
			if (other) {
				const dist = formatDistance(distance3D(item.pos, other.pos), true, prefs.unit, lang);
				return `${loc} · ${dist}`;
			}
		}
	}
	const status = pickText(item.status, lang);
	return status ? `${loc} · ${status}` : loc;
}

function renderRelations() {
	const relBox = el("wsRelSection");
	const rels = state.scene?.relations || [];
	if (!rels.length) {
		relBox.hidden = true;
		return;
	}
	const prefs = getPrefs();
	const calibrated = Boolean(state.scene?.calibrated);
	relBox.hidden = false;
	relBox.innerHTML = `
		<div class="flex items-center gap-gutter-xs text-tertiary">
			${icon("links", 16)}
			<span class="font-body text-label-sm">${escapeHtml(t("relationsTitle", lang))}</span>
		</div>
		${rels
			.map((r) => {
				const a = state.scene.items.find((x) => x.id === r.from);
				const b = state.scene.items.find((x) => x.id === r.to);
				const dist = a && b ? distance3D(a.pos, b.pos) : NaN;
				const rt = TONE[r.tone] || TONE.nominal;
				const hi = state.selectedItemId && (r.from === state.selectedItemId || r.to === state.selectedItemId);
				return `<div class="flex items-center justify-between gap-2 font-body text-label-sm tabular-nums ${hi ? "text-on-surface" : "text-on-surface-variant"}">
					<span class="truncate">${escapeHtml(pickText(r.label, lang))}</span>
					<span class="${hi ? rt.text : "text-on-surface"} font-label whitespace-nowrap">${escapeHtml(formatDistance(dist, calibrated, prefs.unit, lang))}</span>
				</div>`;
			})
			.join("")}
	`;
}

function renderItems() {
	const items = state.scene?.items || [];
	const dedupLabel = t("uniqueItems", lang)(items.length);
	el("wsInsCount").textContent = state.scene?.calibrated
		? dedupLabel
		: `${dedupLabel} · ${t("uncalibratedBadge", lang)}`;

	el("wsItems").innerHTML = items
		.map((item) => {
			const selected = item.id === state.selectedItemId;
			const tone = TONE[item.tone] || TONE.nominal;
			const corners = selected
				? `<span class="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l ${tone.border}" aria-hidden="true"></span>
				   <span class="pointer-events-none absolute top-1.5 right-1.5 w-2 h-2 border-t border-r ${tone.border}" aria-hidden="true"></span>
				   <span class="pointer-events-none absolute bottom-1.5 left-1.5 w-2 h-2 border-b border-l ${tone.border}" aria-hidden="true"></span>
				   <span class="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r ${tone.border}" aria-hidden="true"></span>`
				: "";

			return `
				<button type="button" data-item-id="${item.id}" class="relative shrink-0 w-[76%] md:w-full snap-start text-left p-gutter-md rounded-lg transition-colors duration-reticle-lock ${selected ? `bg-surface-container-high border ${tone.boxBorder}` : "bg-surface border border-outline-variant hover:border-outline"} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary">
					${corners}
					<div class="flex items-center gap-gutter-md">
						<span class="inline-flex items-center justify-center w-9 h-9 rounded bg-surface border border-outline-variant ${tone.text} shrink-0">
							${icon(item.icon, 18)}
						</span>
						<div class="min-w-0">
							<p class="font-title text-title-md text-on-surface truncate">${escapeHtml(pickText(item.name, lang))}</p>
							<p class="font-body text-label-sm ${item.tone === "safe" ? "text-safe" : "text-on-surface-variant"} tabular-nums truncate">${escapeHtml(itemSubtitle(item))}</p>
						</div>
					</div>
				</button>`;
		})
		.join("");

	el("wsItems").querySelectorAll("button[data-item-id]").forEach((btn) => {
		btn.addEventListener("click", () => selectItem(Number(btn.dataset.itemId)));
	});

	renderRelations();
}

function buildOverlayNodes() {
	const reticleWrap = el("wsReticles");
	const svg = el("wsLinksSvg");
	reticleWrap.innerHTML = "";
	svg.innerHTML = "";
	state.reticleEls.clear();
	state.lineEls = [];

	for (const item of state.scene?.items || []) {
		const tone = TONE[item.tone] || TONE.nominal;
		const wrap = document.createElement("div");
		wrap.className = "pointer-events-none absolute left-0 top-0";
		wrap.style.width = "0";
		wrap.style.height = "0";
		wrap.style.transform = "translate3d(-9999px,-9999px,0)";
		wrap.innerHTML = `
			<button type="button" aria-label="${escapeHtml(pickText(item.name, lang))}" class="ws-rbox pointer-events-auto absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2 w-11 h-11 md:w-12 md:h-12 transition-transform duration-reticle-lock focus-visible:outline-none">
				<span class="absolute top-0 left-0 w-2.5 h-2.5 border-t-2 border-l-2 ${tone.border}"></span>
				<span class="absolute top-0 right-0 w-2.5 h-2.5 border-t-2 border-r-2 ${tone.border}"></span>
				<span class="absolute bottom-0 left-0 w-2.5 h-2.5 border-b-2 border-l-2 ${tone.border}"></span>
				<span class="absolute bottom-0 right-0 w-2.5 h-2.5 border-b-2 border-r-2 ${tone.border}"></span>
			</button>
			<span class="ws-reticle-tag pointer-events-none absolute left-0 top-[28px] -translate-x-1/2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-surface-container/90 backdrop-blur-md border ${tone.boxBorder} text-on-surface font-body text-[11px] leading-tight whitespace-nowrap">
				<span class="w-1.5 h-1.5 rounded-full ${tone.dot} shrink-0" aria-hidden="true"></span>
				<span>${escapeHtml(pickText(item.name, lang))}</span>
			</span>`;
		wrap.querySelector("button").addEventListener("click", () => selectItem(item.id));
		reticleWrap.appendChild(wrap);
		state.reticleEls.set(item.id, wrap);
	}

	const ns = "http://www.w3.org/2000/svg";
	const itemsById = new Map((state.scene?.items || []).map((i) => [i.id, i]));
	for (const rel of state.scene?.relations || []) {
		const toneA = TONE[itemsById.get(rel.from)?.tone] || TONE.nominal;
		const toneB = TONE[itemsById.get(rel.to)?.tone] || TONE.nominal;
		const stroke = rel.tone === "safe" ? "#34d399" : rel.tone === "heat" ? "#feab3e" : "#ff6e3b";

		const line = document.createElementNS(ns, "line");
		line.setAttribute("stroke", stroke);
		line.setAttribute("stroke-width", "1.5");
		line.setAttribute("stroke-dasharray", "5 5");

		const dotA = document.createElementNS(ns, "circle");
		dotA.setAttribute("r", "3");
		dotA.setAttribute("fill", toneA.dotHex);

		const dotB = document.createElementNS(ns, "circle");
		dotB.setAttribute("r", "3");
		dotB.setAttribute("fill", toneB.dotHex);

		svg.append(line, dotA, dotB);
		state.lineEls.push({ rel, line, dotA, dotB });
	}
}

function updateOverlayProjection() {
	if (!state.viewer || !state.scene) return;
	const projected = state.viewer.projectWorldPoints(state.scene.items);
	const byId = new Map();
	const w = window.innerWidth;
	const h = window.innerHeight;
	const rightLimit = state.inspectorOpen && w >= 768 ? w - 360 : w + 48;
	let bottomLimit = h + 48;
	if (state.inspectorOpen && w < 768) {
		const ins = el("wsInspector");
		const top = ins ? ins.getBoundingClientRect().top : 0;
		bottomLimit = top > 120 ? top - 12 : h * 0.58;
	}

	for (const p of projected) {
		byId.set(p.id, p);
		const wrap = state.reticleEls.get(p.id);
		if (!wrap) continue;
		const inBounds = p.visible && p.x > -40 && p.x < rightLimit && p.y > -40 && p.y < bottomLimit;
		wrap.style.opacity = inBounds ? "1" : "0";
		if (inBounds) {
			wrap.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
		}
		const rbox = wrap.querySelector(".ws-rbox");
		if (rbox) {
			rbox.style.transform = `translate(-50%, -50%) scale(${p.id === state.selectedItemId ? 1.18 : 1})`;
		}
	}

	for (const { rel, line, dotA, dotB } of state.lineEls) {
		const a = byId.get(rel.from);
		const b = byId.get(rel.to);
		if (!a || !b || !a.visible || !b.visible) {
			line.style.opacity = "0";
			dotA.style.opacity = "0";
			dotB.style.opacity = "0";
			continue;
		}
		line.style.opacity = "0.85";
		dotA.style.opacity = "1";
		dotB.style.opacity = "1";
		line.setAttribute("x1", a.x.toFixed(1));
		line.setAttribute("y1", a.y.toFixed(1));
		line.setAttribute("x2", b.x.toFixed(1));
		line.setAttribute("y2", b.y.toFixed(1));
		dotA.setAttribute("cx", a.x.toFixed(1));
		dotA.setAttribute("cy", a.y.toFixed(1));
		dotB.setAttribute("cx", b.x.toFixed(1));
		dotB.setAttribute("cy", b.y.toFixed(1));
	}
}

function selectItem(id) {
	const next = state.selectedItemId === id ? null : id;
	state.selectedItemId = next;
	const item = (state.scene?.items || []).find((i) => i.id === next);
	if (state.viewer) {
		state.viewer.setFocusId(state.scene?.semanticSupported && state.semanticOn && next ? next : 0);
		if (item) state.viewer.focusPoint(item.pos, 3.35);
	}
	renderItems();
}

async function loadActiveQuality(isSwap = false) {
	if (!state.viewer || !state.scene) return;
	const prefs = getPrefs();
	const tier = prefs.quality === "hd" ? "hd" : "eco";
	const url = tier === "hd" ? state.scene.hdUrl : state.scene.lodUrl;
	const scaleMul = tier === "hd" ? state.scene.hdScaleMul : state.scene.lodScaleMul;
	setLoader(true, isSwap ? t("switchingLod", lang)(tier) : t("loadingSplat", lang)(tier, 0), 0.04);
	try {
		await state.viewer.loadScene(url, {
			mode: state.scene.loaderMode,
			scaleMul,
			onProgress: (p) => setLoader(true, t("loadingSplat", lang)(tier, p), p),
		});
		state.viewer.setSemanticEnabled(state.scene.semanticSupported && state.semanticOn);
		state.viewer.setWireframeVisible(state.wireframeOn);
		setLoader(false);
	} catch (err) {
		setLoader(false);
		showToast(`${t("loadErr", lang)}${err instanceof Error ? err.message : String(err)}`);
	}
}

function setInspectorOpen(open) {
	state.inspectorOpen = open;
	el("wsInspector").hidden = !open;
	el("btnWsInspector").setAttribute("aria-expanded", open ? "true" : "false");
}

async function refreshCloudHealth() {
	const status = await fetchCloudHealth();
	state.cloudStatus = status;
	renderCloudVerifyCard(el("settingsCloudCard"), status, lang);
}

async function boot() {
	applyStaticUi();
	initToolbarA11y();

	bindSettingsPopover({
		trigger: el("btnWsSettings"),
		popover: el("settingsPopover"),
		closeBtn: el("btnCloseSettings"),
		onOpen: refreshCloudHealth,
	});

	const res = await fetch("./assets/workbench/scenes-catalog.json", { cache: "no-cache" });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const catalog = await res.json();
	const scenes = Array.isArray(catalog.scenes) ? catalog.scenes : [];
	state.scene = scenes.find((s) => s.id === requestedSceneId) || scenes[0];
	if (!state.scene) throw new Error("No scenes available");

	const customNames = getCustomNames();
	const sceneTitle = customNames[state.scene.id] || pickText(state.scene.title, lang);
	el("wsSceneName").textContent = sceneTitle;
	el("wsSplatCount").textContent = `${Number(state.scene.splatCount).toLocaleString()} ${t("splatsUnit", lang)}`;

	state.semanticOn = false;
	state.selectedItemId = null;

	buildOverlayNodes();
	renderItems();
	syncToolbarAria();
	setInspectorOpen(true);

	const viewer = new WorkspaceSplatViewer(el("wsCanvas"), {
		isMobile: window.innerWidth < 900,
		onFrame: updateOverlayProjection,
	});
	state.viewer = viewer;

	if (!viewer.useWebGL) {
		el("webglFallback").hidden = false;
		return;
	}

	if (state.scene.presets?.[0]) viewer.flyToPreset(state.scene.presets[0], true);
	viewer.setFocusId(0);
	viewer.setSemanticEnabled(false);

	await loadActiveQuality(false);
	refreshCloudHealth();
}

el("btnWsInspector").addEventListener("click", () => setInspectorOpen(!state.inspectorOpen));

el("toolSemantic").addEventListener("click", () => {
	if (!state.scene?.semanticSupported) return;
	state.semanticOn = !state.semanticOn;
	state.viewer?.setSemanticEnabled(state.semanticOn);
	state.viewer?.setFocusId(state.semanticOn && state.selectedItemId ? state.selectedItemId : 0);
	syncToolbarAria();
});
el("toolWireframe").addEventListener("click", () => {
	state.wireframeOn = !state.wireframeOn;
	state.viewer?.setWireframeVisible(state.wireframeOn);
	syncToolbarAria();
});
el("toolLinks").addEventListener("click", () => {
	state.linksOn = !state.linksOn;
	syncToolbarAria();
});
el("toolReset").addEventListener("click", () => {
	const first = state.scene?.presets?.[0];
	if (first && state.viewer) {
		state.selectedItemId = null;
		state.viewer.setFocusId(0);
		state.viewer.flyToPreset(first);
		renderItems();
	}
});
el("toolShare").addEventListener("click", async () => {
	try {
		await navigator.clipboard.writeText(window.location.href);
		showToast(t("copiedOk", lang));
	} catch {
		showToast(t("copiedErr", lang));
	}
});

el("prefLangZh").addEventListener("click", () => setLang("zh"));
el("prefLangEn").addEventListener("click", () => setLang("en"));
el("prefQualityEco").addEventListener("click", () => { savePrefs({ quality: "eco" }); syncPrefButtons(); loadActiveQuality(true); });
el("prefQualityHd").addEventListener("click", () => { savePrefs({ quality: "hd" }); syncPrefButtons(); loadActiveQuality(true); });
el("prefUnitM").addEventListener("click", () => { savePrefs({ unit: "m" }); syncPrefButtons(); renderItems(); });
el("prefUnitCm").addEventListener("click", () => { savePrefs({ unit: "cm" }); syncPrefButtons(); renderItems(); });

window.addEventListener("beforeunload", () => state.viewer?.dispose());

boot().catch((err) => {
	showToast(`${t("loadErr", lang)}${err instanceof Error ? err.message : String(err)}`);
});
