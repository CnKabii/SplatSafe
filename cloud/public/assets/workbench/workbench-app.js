import {
	HIDDEN_JOBS_KEY,
	HIDDEN_SCENES_KEY,
	bindSettingsPopover,
	escapeHtml,
	fetchCloudHealth,
	fmtBytes,
	getCustomNames,
	getHiddenIds,
	getLang,
	getPrefs,
	icon,
	installDialogLightDismiss,
	pickText,
	renderCloudVerifyCard,
	saveCustomName,
	saveHiddenIds,
	savePrefs,
	setLang,
	t,
} from "./i18n.js";

const R2_MAX_FILE_BYTES = 50 * 1024 * 1024;
const lang = getLang();
document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
document.title = lang === "en"
	? "SplatSafe — Spatial Review Workbench"
	: "SplatSafe（燧境）— 空间检视工作台";

const el = (id) => document.getElementById(id);

const scanDialog = el("scanDialog");
const renameDialog = el("renameDialog");
const deleteDialog = el("deleteDialog");
installDialogLightDismiss(scanDialog);
installDialogLightDismiss(renameDialog);
installDialogLightDismiss(deleteDialog);

const state = {
	scenes: [],
	defaultSceneId: "audit-room",
	jobs: [],
	localUploads: [], // { id, name, thumbUrl, sizeBytes, loadedBytes, pct, status: 'uploading'|'modeling'|'failed', error }
	search: "",
	scanMode: "demo",
	selectedFile: null,
	turnstileSitekey: "",
	turnstileScriptLoading: false,
	turnstileScriptReady: false,
	turnstileWidgetId: null,
	turnstileToken: "",
	cloudStatus: null,
	guideStep: 0,
	pendingRename: null, // { type: 'scene'|'upload', id, currentName }
	pendingDelete: null, // { type: 'scene'|'job'|'upload', id, name }
	pollTimer: null,
};

function applyStaticCopy() {
	const showcaseHref = lang === "en" ? "./index.html" : "./zh.html";
	el("brandLink").href = showcaseHref;
	el("brandTitle").textContent = t("brandTitle", lang);
	el("btnGuide").innerHTML = `<span class="text-secondary inline-flex">${icon("guide", 18)}</span><span class="hidden md:inline font-body text-label-lg">${escapeHtml(t("guideDesktop", lang))}</span><span class="md:hidden font-body text-label-sm">${escapeHtml(t("guideMobile", lang))}</span>`;
	el("btnLang").textContent = lang === "en" ? "中文" : "EN";
	el("btnSettings").innerHTML = icon("sliders", 18);
	el("btnSettings").setAttribute("aria-label", t("settings", lang));

	el("heroTitle").textContent = t("heroTitle", lang);
	el("cmdNewBtn").innerHTML = icon("plus", 20);
	el("cmdNewBtn").setAttribute("aria-label", t("newScan", lang));
	const syncSearchPlaceholder = () => {
		const isMobile = window.innerWidth < 768;
		el("cmdSearch").placeholder = t(isMobile ? "searchPlaceholderMobile" : "searchPlaceholder", lang);
	};
	syncSearchPlaceholder();
	window.addEventListener("resize", syncSearchPlaceholder);
	el("cmdSearchLabel").textContent = t("searchPlaceholder", lang);
	el("cmdGoBtn").innerHTML = icon("arrowRight", 20);
	el("cmdGoBtn").setAttribute("aria-label", t("enter3d", lang));

	// 3 Clean Photographic Capability Cards (no permanent corner reticle ticks)
	const caps = [
		{
			img: "./assets/workbench/images/flow_card_splats.jpg?v=2",
			alt: t("cap1Title", lang).replace(/\n/g, " "),
			title: t("cap1Title", lang),
			href: `./workspace.html?scene=m1-room&lang=${lang}`,
		},
		{
			img: "./assets/workbench/images/flow_card_audit.jpg",
			alt: t("cap2Title", lang).replace(/\n/g, " "),
			title: t("cap2Title", lang),
			href: `./workspace.html?scene=audit-room&lang=${lang}`,
		},
		{
			img: "./assets/workbench/images/flow_card_links.jpg",
			alt: t("cap3Title", lang).replace(/\n/g, " "),
			title: t("cap3Title", lang),
			href: `./workspace.html?scene=audit-room&lang=${lang}#relations`,
		},
	];
	el("capGrid").innerHTML = caps
		.map(
			(c) => `
			<a href="${escapeHtml(c.href)}" class="relative group block shrink-0 w-[76%] md:w-auto snap-start rounded-xl overflow-hidden bg-surface-container border border-outline-variant hover:border-outline transition-colors duration-reticle-lock aspect-[16/9]">
				<img src="${escapeHtml(c.img)}" alt="${escapeHtml(c.alt)}" class="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition-opacity duration-reticle-lock" loading="eager" />
				<div class="absolute inset-0 bg-gradient-to-t from-surface via-surface/65 to-transparent"></div>
				<div class="absolute inset-x-0 bottom-0 p-gutter-md md:p-gutter-lg">
					<p class="font-title text-title-md text-on-surface leading-snug">${escapeHtml(c.title).replace(/\n/g, "<br>")}</p>
				</div>
			</a>`,
		)
		.join("");

	el("spacesHeadingIcon").innerHTML = icon("grid", 20);
	el("spacesHeadingText").textContent = t("spacesHeading", lang);
	el("btnRestoreSamples").textContent = t("restoreSamples", lang);

	// Footer
	el("footerDesktop").textContent = t("footerDesktop", lang);
	el("footerMobile").textContent = t("footerMobile", lang);
	el("linkCapture").innerHTML = icon("book", 18);
	el("linkCapture").setAttribute("aria-label", t("footerCapture", lang));
	el("linkShowcase").href = showcaseHref;
	el("linkShowcase").innerHTML = icon("orbit", 18);
	el("linkShowcase").setAttribute("aria-label", t("footerShowcase", lang));

	// Settings popover copy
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

	// Scan modal copy
	el("scanDialogTitle").textContent = t("scanTitle", lang);
	el("scanDialogSub").textContent = t("scanSub", lang);
	el("btnCloseScan").innerHTML = icon("close", 18);
	el("btnCloseScan").setAttribute("aria-label", t("close", lang));
	el("scanModeDemo").textContent = t("scanTabDemo", lang);
	el("scanModeCloud").textContent = t("scanTabCloud", lang);
	el("scanDemoIcon").innerHTML = icon("guide", 20);
	el("scanDemoBanner").textContent = t("scanDemoBanner", lang);
	el("scanDemoBannerSub").textContent = t("scanDemoBannerSub", lang);
	el("scanNameLabel").textContent = t("scanNameLabel", lang);
	el("scanNameInput").value = t("scanNameDefault", lang);
	el("scanDropIcon").innerHTML = icon("video", 22);
	el("scanDropTitle").textContent = t("scanDropTitle", lang);
	el("scanDropMeta").textContent = t("scanDropMeta", lang);
	el("btnScanCancel").textContent = t("cancel", lang);

	// Rename & Delete copy
	el("renameDialogTitle").textContent = t("renameTitle", lang);
	el("renameInput").placeholder = t("renamePlaceholder", lang);
	el("btnCloseRename").innerHTML = icon("close", 18);
	el("btnRenameCancel").textContent = t("cancel", lang);
	el("btnRenameSave").textContent = t("save", lang);

	el("deleteDialogTitle").textContent = t("deleteTitle", lang);
	el("btnCloseDelete").innerHTML = icon("close", 18);
	el("btnDeleteCancel").textContent = t("cancel", lang);
	el("btnDeleteConfirm").textContent = t("deleteBtn", lang);

	el("btnGuideSkip").textContent = t("guideSkip", lang);

	syncPrefButtons();
	updateScanControls();
	renderCloudVerifyCard(el("settingsCloudCard"), state.cloudStatus, lang);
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

function extractVideoPoster(file) {
	return new Promise((resolve) => {
		const fallback = "./assets/workbench/images/space_dorm_402.jpg";
		try {
			const url = URL.createObjectURL(file);
			const video = document.createElement("video");
			video.preload = "metadata";
			video.muted = true;
			video.playsInline = true;
			const timer = setTimeout(() => {
				URL.revokeObjectURL(url);
				resolve(fallback);
			}, 3000);
			video.addEventListener("loadeddata", () => {
				try {
					video.currentTime = Math.min(0.4, (video.duration || 1) * 0.1);
				} catch {
					clearTimeout(timer);
					URL.revokeObjectURL(url);
					resolve(fallback);
				}
			}, { once: true });
			video.addEventListener("seeked", () => {
				clearTimeout(timer);
				try {
					const canvas = document.createElement("canvas");
					canvas.width = 640;
					canvas.height = 400;
					const ctx = canvas.getContext("2d");
					ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
					const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
					URL.revokeObjectURL(url);
					resolve(dataUrl);
				} catch {
					URL.revokeObjectURL(url);
					resolve(fallback);
				}
			}, { once: true });
			video.addEventListener("error", () => {
				clearTimeout(timer);
				URL.revokeObjectURL(url);
				resolve(fallback);
			}, { once: true });
			video.src = url;
		} catch {
			resolve(fallback);
		}
	});
}

function renderCardActions(type, id, name) {
	return `
		<div class="absolute top-gutter-sm right-gutter-sm md:top-gutter-md md:right-gutter-md z-20 flex items-center gap-gutter-xs opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 pointer-events-auto md:pointer-events-none md:group-hover:pointer-events-auto md:focus-within:pointer-events-auto transition-opacity duration-state-change">
			${type === "job" ? "" : `<button type="button" data-action="rename" data-type="${escapeHtml(type)}" data-id="${escapeHtml(id)}" data-name="${escapeHtml(name)}" aria-label="${escapeHtml(t("renameAction", lang))}" title="${escapeHtml(t("renameAction", lang))}" class="inline-flex items-center justify-center w-[44px] h-[44px] md:w-9 md:h-9 rounded-full bg-surface/80 backdrop-blur-md border border-outline-variant text-on-surface-variant hover:text-on-surface hover:border-outline transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary">${icon("edit", 16)}</button>`}
			<button type="button" data-action="delete" data-type="${escapeHtml(type)}" data-id="${escapeHtml(id)}" data-name="${escapeHtml(name)}" aria-label="${escapeHtml(t("deleteAction", lang))}" title="${escapeHtml(t("deleteAction", lang))}" class="inline-flex items-center justify-center w-[44px] h-[44px] md:w-9 md:h-9 rounded-full bg-surface/80 backdrop-blur-md border border-outline-variant text-on-surface-variant hover:text-error hover:border-error/60 transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary">${icon("trash", 16)}</button>
		</div>`;
}

function renderUploadingCard(u) {
	const pct = Math.max(0, Math.min(100, Math.round(u.pct || 0)));
	const sizeText = `${fmtBytes(u.loadedBytes)} / ${fmtBytes(u.sizeBytes)}`;
	if (u.status === "failed") {
		return `
			<article class="relative group rounded-xl overflow-hidden bg-surface-container border border-error/45 aspect-[16/10]" data-upload-id="${escapeHtml(u.id)}">
				${renderCardActions("upload", u.id, u.name)}
				<img src="${escapeHtml(u.thumbUrl)}" alt="${escapeHtml(u.name)}" class="w-full h-full object-cover blur-md scale-105 opacity-30" />
				<div class="absolute inset-0 bg-gradient-to-t from-surface via-surface/65 to-surface/35"></div>
				<div class="absolute inset-x-0 bottom-0 p-gutter-lg md:p-gutter-xl">
					<h2 class="font-title text-title-md text-on-surface mb-gutter-xs truncate">${escapeHtml(u.name)}</h2>
					<div class="flex items-center gap-gutter-sm flex-wrap font-label text-label-sm text-error">
						<span class="w-2 h-2 rounded-full bg-error shrink-0" aria-hidden="true"></span>
						<span>${escapeHtml(u.error || t("modelingFailed", lang))}</span>
					</div>
				</div>
			</article>`;
	}
	if (u.status === "modeling") {
		return `
			<article class="relative group rounded-xl overflow-hidden bg-surface-container border border-outline-variant aspect-[16/10]" data-upload-id="${escapeHtml(u.id)}">
				${renderCardActions("upload", u.id, u.name)}
				<img src="${escapeHtml(u.thumbUrl)}" alt="${escapeHtml(u.name)}" class="w-full h-full object-cover blur-md scale-105 opacity-45" />
				<div class="absolute inset-0 bg-gradient-to-t from-surface via-surface/55 to-surface/35"></div>
				<div class="absolute inset-0 flex flex-col items-center justify-center pb-gutter-xl pointer-events-none">
					<div class="relative flex items-center justify-center w-16 h-16">
						<span class="absolute inset-1 rounded-full border border-secondary/40 animate-ping"></span>
						<span class="absolute inset-2 rounded-full border border-dashed border-primary/70 animate-splat-orbit"></span>
						<span class="w-2.5 h-2.5 rounded-full bg-primary shadow-[0_0_12px_#ff561f] animate-pulse"></span>
						<span class="absolute top-2 left-3 w-1.5 h-1.5 rounded-full bg-secondary animate-pulse"></span>
						<span class="absolute bottom-3 right-2.5 w-1.5 h-1.5 rounded-full bg-tertiary animate-pulse"></span>
					</div>
				</div>
				<div class="absolute inset-x-0 bottom-0 p-gutter-lg md:p-gutter-xl">
					<h2 class="font-title text-title-md text-on-surface mb-gutter-xs truncate">${escapeHtml(u.name)}</h2>
					<div class="flex items-center gap-gutter-md flex-wrap font-label text-label-sm text-on-surface-variant tabular-nums">
						<span class="inline-flex items-center gap-gutter-xs text-secondary">
							<span class="w-2 h-2 rounded-full bg-secondary animate-pulse" aria-hidden="true"></span>
							<span>${escapeHtml(t("modelingLabel", lang))}</span>
						</span>
						<span>${escapeHtml(t("modelingSub", lang))}</span>
					</div>
				</div>
			</article>`;
	}
	return `
		<article class="relative group rounded-xl overflow-hidden bg-surface-container border border-outline-variant aspect-[16/10]" data-upload-id="${escapeHtml(u.id)}">
			<img src="${escapeHtml(u.thumbUrl)}" alt="${escapeHtml(u.name)}" class="w-full h-full object-cover blur-md scale-105 opacity-45" />
			<div class="absolute inset-0 bg-gradient-to-t from-surface via-surface/55 to-surface/35"></div>
			<div class="absolute inset-0 flex flex-col items-center justify-center pb-gutter-xl pointer-events-none">
				<div class="relative flex items-center justify-center w-14 h-14">
					<div class="absolute inset-0 rounded-full border-2 border-outline-variant"></div>
					<div class="absolute inset-0 rounded-full border-2 border-transparent border-t-primary border-r-primary/60 animate-spin"></div>
					<span class="font-label text-label-sm text-on-surface tabular-nums">${pct}%</span>
				</div>
			</div>
			<div class="absolute inset-x-0 bottom-0 p-gutter-lg md:p-gutter-xl">
				<h2 class="font-title text-title-md text-on-surface mb-gutter-xs truncate">${escapeHtml(u.name)}</h2>
				<div class="flex items-center gap-gutter-md flex-wrap font-label text-label-sm text-on-surface-variant tabular-nums">
					<span class="inline-flex items-center gap-gutter-xs text-primary">
						<span class="w-2 h-2 rounded-full bg-primary animate-pulse" aria-hidden="true"></span>
						<span class="hidden md:inline">${escapeHtml(t("uploadingLabel", lang)(pct))}</span>
						<span class="md:hidden">${escapeHtml(t("uploadingLabelMobile", lang)(pct))}</span>
					</span>
					<span>${escapeHtml(sizeText)}</span>
				</div>
			</div>
		</article>`;
}

function renderActiveJobCard(job) {
	const isFailed = job.status === "failed";
	const name = job.scene_name || "3DGS Space";
	return `
		<article class="relative group rounded-xl overflow-hidden bg-surface-container border ${isFailed ? "border-error/45" : "border-outline-variant"} aspect-[16/10]" data-job-id="${escapeHtml(job.id)}">
			${renderCardActions("job", job.id, name)}
			<img src="./assets/workbench/images/space_studio_m1.jpg" alt="${escapeHtml(name)}" class="w-full h-full object-cover blur-md scale-105 opacity-40" />
			<div class="absolute inset-0 bg-gradient-to-t from-surface via-surface/55 to-surface/35"></div>
			${isFailed ? "" : `
				<div class="absolute inset-0 flex flex-col items-center justify-center pb-gutter-xl pointer-events-none">
					<div class="relative flex items-center justify-center w-16 h-16">
						<span class="absolute inset-1 rounded-full border border-secondary/40 animate-ping"></span>
						<span class="absolute inset-2 rounded-full border border-dashed border-primary/70 animate-splat-orbit"></span>
						<span class="w-2.5 h-2.5 rounded-full bg-primary shadow-[0_0_12px_#ff561f] animate-pulse"></span>
						<span class="absolute top-2 left-3 w-1.5 h-1.5 rounded-full bg-secondary animate-pulse"></span>
						<span class="absolute bottom-3 right-2.5 w-1.5 h-1.5 rounded-full bg-tertiary animate-pulse"></span>
					</div>
				</div>`}
			<div class="absolute inset-x-0 bottom-0 p-gutter-lg md:p-gutter-xl">
				<h2 class="font-title text-title-md text-on-surface mb-gutter-xs truncate">${escapeHtml(name)}</h2>
				<div class="flex items-center gap-gutter-md flex-wrap font-label text-label-sm ${isFailed ? "text-error" : "text-on-surface-variant"} tabular-nums">
					<span class="inline-flex items-center gap-gutter-xs ${isFailed ? "text-error" : "text-secondary"}">
						<span class="w-2 h-2 rounded-full ${isFailed ? "bg-error" : "bg-secondary animate-pulse"}" aria-hidden="true"></span>
						<span>${escapeHtml(isFailed ? (job.error || t("modelingFailed", lang)) : t("modelingLabel", lang))}</span>
					</span>
					${isFailed ? "" : `<span>${escapeHtml(t("modelingSub", lang))}</span>`}
				</div>
			</div>
		</article>`;
}

function renderSpaceGrid() {
	const hiddenScenes = getHiddenIds(HIDDEN_SCENES_KEY);
	const hiddenJobs = getHiddenIds(HIDDEN_JOBS_KEY);
	const customNames = getCustomNames();
	const q = state.search.trim().toLowerCase();

	el("btnRestoreSamples").hidden = hiddenScenes.size === 0;

	const uploadCardsHtml = state.localUploads
		.filter((u) => !q || u.name.toLowerCase().includes(q))
		.map(renderUploadingCard)
		.join("");

	const visibleJobs = state.jobs.filter((j) => {
		if (hiddenJobs.has(j.id)) return false;
		if (j.status !== "queued" && j.status !== "dispatched" && j.status !== "running" && j.status !== "failed") {
			return false;
		}
		if (q && !(j.scene_name || "").toLowerCase().includes(q)) return false;
		return true;
	});
	const jobCardsHtml = visibleJobs.map(renderActiveJobCard).join("");

	const visibleScenes = state.scenes.filter((s) => {
		if (hiddenScenes.has(s.id)) return false;
		const title = customNames[s.id] || pickText(s.title, lang);
		if (!q) return true;
		return s.id.toLowerCase().includes(q) || title.toLowerCase().includes(q);
	});

	const sceneCardsHtml = visibleScenes
		.map((s) => {
			const href = `./workspace.html?scene=${encodeURIComponent(s.id)}&lang=${lang}`;
			const img = s.thumbnail || "./assets/workbench/images/space_dorm_402.jpg";
			const title = customNames[s.id] || pickText(s.title, lang);
			const isGuided = state.guideStep === 3 && s.id === state.defaultSceneId;
			return `
				<article class="relative group rounded-xl overflow-hidden bg-surface-container border ${isGuided ? "ring-2 ring-primary border-primary" : "border-outline-variant hover:border-outline"} transition-colors duration-reticle-lock aspect-[16/10]" data-scene-id="${escapeHtml(s.id)}">
					<a href="${escapeHtml(href)}" aria-label="${escapeHtml(title)} — ${escapeHtml(t("enter3d", lang))}" class="absolute inset-0 z-10"></a>
					${renderCardActions("scene", s.id, title)}
					<img src="${escapeHtml(img)}" alt="${escapeHtml(title)}" class="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity duration-reticle-lock" />
					<div class="absolute inset-0 bg-gradient-to-t from-surface via-surface/40 to-transparent"></div>
					<div class="absolute inset-x-0 bottom-0 p-gutter-lg md:p-gutter-xl">
						<h2 class="font-title text-title-md text-on-surface truncate">${escapeHtml(title)}</h2>
					</div>
				</article>`;
		})
		.join("");

	const newGuided = state.guideStep === 1;
	const newCardHtml = `
		<button
			id="cardNewScan"
			type="button"
			class="relative group rounded-xl bg-surface-container/60 border border-dashed ${newGuided ? "ring-2 ring-secondary border-secondary" : "border-outline hover:border-primary"} transition-colors duration-reticle-lock aspect-[16/10] flex flex-col items-center justify-center gap-gutter-sm md:gap-gutter-md p-gutter-lg text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
		>
			<span class="inline-flex items-center justify-center w-11 h-11 md:w-12 md:h-12 rounded-full bg-surface-container-high border border-outline-variant group-hover:border-primary text-primary transition-colors duration-state-change">
				${icon("plus", 24)}
			</span>
			<div>
				<p class="font-title text-title-md text-on-surface">${escapeHtml(t("newCardTitle", lang))}</p>
				<p class="font-label text-label-sm text-on-surface-variant mt-gutter-xs">${escapeHtml(t("newCardSub", lang))}</p>
			</div>
		</button>`;

	el("spaceGrid").innerHTML = uploadCardsHtml + jobCardsHtml + sceneCardsHtml + newCardHtml;

	const cardNew = el("cardNewScan");
	if (cardNew) cardNew.addEventListener("click", () => openScanDialog());

	el("spaceGrid").querySelectorAll("button[data-action]").forEach((btn) => {
		btn.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const { action, type, id, name } = btn.dataset;
			if (action === "rename") {
				state.pendingRename = { type, id, currentName: name };
				el("renameInput").value = name || "";
				renameDialog.showModal();
				setTimeout(() => el("renameInput").select(), 20);
			} else if (action === "delete") {
				state.pendingDelete = { type, id, name };
				el("deleteDialogDesc").textContent = t("deleteDesc", lang)(name || id);
				deleteDialog.showModal();
			}
		});
	});
}

function setScanError(msg) {
	const box = el("scanErrBanner");
	box.textContent = msg || "";
	box.hidden = !msg;
}

function updateScanControls() {
	const isDemo = state.scanMode === "demo";
	el("scanModeDemo").setAttribute("aria-pressed", isDemo ? "true" : "false");
	el("scanModeCloud").setAttribute("aria-pressed", !isDemo ? "true" : "false");
	el("scanModeDemo").className = isDemo
		? "min-h-[38px] px-gutter-sm rounded-full bg-surface-container-high border border-outline text-on-surface font-body text-label-sm transition-colors duration-state-change"
		: "min-h-[38px] px-gutter-sm rounded-full border border-transparent text-on-surface-variant hover:text-on-surface font-body text-label-sm transition-colors duration-state-change";
	el("scanModeCloud").className = !isDemo
		? "min-h-[38px] px-gutter-sm rounded-full bg-surface-container-high border border-outline text-on-surface font-body text-label-sm transition-colors duration-state-change"
		: "min-h-[38px] px-gutter-sm rounded-full border border-transparent text-on-surface-variant hover:text-on-surface font-body text-label-sm transition-colors duration-state-change";
	el("scanDemoPanel").hidden = !isDemo;
	el("scanCloudPanel").hidden = isDemo;
	el("btnScanSubmit").textContent = isDemo ? t("scanDemoBtn", lang) : t("scanStartUpload", lang);
}

function ensureTurnstileScript() {
	if (window.turnstile) {
		state.turnstileScriptReady = true;
		return Promise.resolve();
	}
	if (state.turnstileScriptLoading) {
		return new Promise((resolve) => {
			const check = setInterval(() => {
				if (window.turnstile) {
					clearInterval(check);
					state.turnstileScriptReady = true;
					resolve();
				}
			}, 120);
		});
	}
	state.turnstileScriptLoading = true;
	return new Promise((resolve, reject) => {
		const s = document.createElement("script");
		s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
		s.async = true;
		s.defer = true;
		s.onload = () => {
			state.turnstileScriptReady = true;
			resolve();
		};
		s.onerror = () => reject(new Error("Turnstile script failed"));
		document.head.appendChild(s);
	});
}

async function mountTurnstile() {
	if (!state.turnstileSitekey) {
		setScanError(t("scanNoTurnstile", lang));
		return;
	}
	try {
		await ensureTurnstileScript();
		const slot = el("scanTurnstileSlot");
		if (state.turnstileWidgetId !== null) {
			try { window.turnstile.remove(state.turnstileWidgetId); } catch { /* ignore */ }
			state.turnstileWidgetId = null;
		}
		state.turnstileToken = "";
		state.turnstileWidgetId = window.turnstile.render(slot, {
			sitekey: state.turnstileSitekey,
			action: "storage_put",
			theme: "dark",
			callback: (tok) => { state.turnstileToken = tok; setScanError(""); },
			"expired-callback": () => { state.turnstileToken = ""; },
			"error-callback": () => { state.turnstileToken = ""; },
		});
	} catch (err) {
		setScanError(err instanceof Error ? err.message : String(err));
	}
}

function openScanDialog(prefillFile = null) {
	setScanError("");
	if (prefillFile) {
		state.scanMode = "cloud";
		setSelectedVideo(prefillFile);
	} else {
		state.scanMode = state.guideStep === 1 ? "demo" : state.scanMode;
	}
	updateScanControls();
	if (!scanDialog.open) scanDialog.showModal();
	if (state.scanMode === "cloud") mountTurnstile();
	if (state.guideStep === 1) {
		state.guideStep = 2;
		renderGuide();
	}
}

function setSelectedVideo(file) {
	state.selectedFile = null;
	if (!file) {
		el("scanFilePill").hidden = true;
		return;
	}
	if (file.size > R2_MAX_FILE_BYTES) {
		const mb = (file.size / (1024 * 1024)).toFixed(1);
		setScanError(t("scanTooLarge", lang)(mb));
		el("scanFilePill").hidden = true;
		return;
	}
	state.selectedFile = file;
	el("scanFileName").textContent = `${file.name} · ${fmtBytes(file.size)}`;
	el("scanFilePill").hidden = false;
	const cleanTitle = file.name.replace(/\.[^.]+$/, "").slice(0, 48);
	if (cleanTitle) el("scanNameInput").value = cleanTitle;
	setScanError("");
}

function sanitizeKeySegment(name) {
	return String(name || "scan.mp4").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "scan.mp4";
}

async function startCloudUpload() {
	if (!state.selectedFile) {
		setScanError(t("scanNeedFile", lang));
		return;
	}
	if (!state.turnstileToken) {
		setScanError(t("scanTurnstileHint", lang));
		return;
	}
	const file = state.selectedFile;
	const token = state.turnstileToken;
	const projectName = (el("scanNameInput").value || "").trim() || t("scanNameDefault", lang);
	const key = `uploads/${Date.now()}-${sanitizeKeySegment(file.name)}`;
	const uploadId = `up-${Date.now()}`;

	const thumbUrl = await extractVideoPoster(file);
	const entry = {
		id: uploadId,
		name: projectName,
		thumbUrl,
		sizeBytes: file.size,
		loadedBytes: 0,
		pct: 1,
		status: "uploading",
		error: "",
	};
	state.localUploads.unshift(entry);
	scanDialog.close();
	renderSpaceGrid();

	const xhr = new XMLHttpRequest();
	xhr.open("PUT", `/api/storage/put?key=${encodeURIComponent(key)}`);
	xhr.setRequestHeader("X-Turnstile-Token", token);
	xhr.setRequestHeader("Content-Type", file.type || "video/mp4");

	xhr.upload.addEventListener("progress", (ev) => {
		if (ev.lengthComputable) {
			entry.loadedBytes = ev.loaded;
			entry.pct = Math.max(1, Math.min(99, (ev.loaded / ev.total) * 100));
			renderSpaceGrid();
		}
	});
	xhr.addEventListener("load", () => {
		if (xhr.status >= 200 && xhr.status < 300) {
			entry.loadedBytes = entry.sizeBytes;
			entry.pct = 100;
			entry.status = "modeling";
		} else {
			entry.status = "failed";
			try {
				const j = JSON.parse(xhr.responseText);
				entry.error = j.error || `HTTP ${xhr.status}`;
			} catch {
				entry.error = `HTTP ${xhr.status}`;
			}
		}
		renderSpaceGrid();
		refreshCloudHealth();
	});
	xhr.addEventListener("error", () => {
		entry.status = "failed";
		entry.error = t("modelingFailed", lang);
		renderSpaceGrid();
	});
	xhr.send(file);
	state.selectedFile = null;
	el("scanFilePill").hidden = true;
}

function renderGuide() {
	const box = el("guideCoachmark");
	if (state.guideStep <= 0) {
		box.hidden = true;
		renderSpaceGrid();
		return;
	}
	box.hidden = false;
	const nextBtn = el("btnGuideNext");
	const enterLink = el("linkGuideEnter");
	if (state.guideStep === 1) {
		el("guidePill").textContent = t("guideStep1Pill", lang);
		el("guideTitle").textContent = t("guideStep1Title", lang);
		el("guideBody").textContent = t("guideStep1Body", lang);
		nextBtn.hidden = false;
		enterLink.hidden = true;
		nextBtn.textContent = t("guideStep1Btn", lang);
	} else if (state.guideStep === 2) {
		el("guidePill").textContent = t("guideStep2Pill", lang);
		el("guideTitle").textContent = t("guideStep2Title", lang);
		el("guideBody").textContent = t("guideStep2Body", lang);
		nextBtn.hidden = false;
		enterLink.hidden = true;
		nextBtn.textContent = t("guideStep2Btn", lang);
	} else {
		el("guidePill").textContent = t("guideStep3Pill", lang);
		el("guideTitle").textContent = t("guideStep3Title", lang);
		el("guideBody").textContent = t("guideStep3Body", lang);
		nextBtn.hidden = true;
		enterLink.hidden = false;
		enterLink.textContent = t("guideStep3Btn", lang);
		enterLink.href = `./workspace.html?scene=${encodeURIComponent(state.defaultSceneId)}&lang=${lang}`;
	}
	renderSpaceGrid();
}

async function refreshCloudHealth() {
	const status = await fetchCloudHealth();
	state.cloudStatus = status;
	if (status.health?.turnstile_sitekey) {
		state.turnstileSitekey = status.health.turnstile_sitekey;
	}
	renderCloudVerifyCard(el("settingsCloudCard"), status, lang);
}

async function refreshJobs() {
	try {
		const res = await fetch("/api/jobs", { cache: "no-store" });
		if (!res.ok) return;
		const data = await res.json();
		state.jobs = Array.isArray(data.jobs) ? data.jobs : [];
		renderSpaceGrid();
		const hasActive = state.jobs.some((j) => j.status === "queued" || j.status === "dispatched" || j.status === "running");
		clearTimeout(state.pollTimer);
		if (hasActive) {
			state.pollTimer = setTimeout(refreshJobs, 4000);
		}
	} catch {
		// Silent fail in offline preview
	}
}

async function boot() {
	applyStaticCopy();

	bindSettingsPopover({
		trigger: el("btnSettings"),
		popover: el("settingsPopover"),
		closeBtn: el("btnCloseSettings"),
		onOpen: refreshCloudHealth,
	});

	const res = await fetch("./assets/workbench/scenes-catalog.json", { cache: "no-cache" });
	if (res.ok) {
		const catalog = await res.json();
		state.scenes = Array.isArray(catalog.scenes) ? catalog.scenes : [];
		state.defaultSceneId = catalog.defaultSceneId || "audit-room";
	}
	renderSpaceGrid();

	await Promise.allSettled([refreshCloudHealth(), refreshJobs()]);
}

// Header & navigation bindings
el("btnLang").addEventListener("click", () => setLang(lang === "en" ? "zh" : "en"));
el("btnGuide").addEventListener("click", () => { state.guideStep = 1; renderGuide(); });
el("btnGuideSkip").addEventListener("click", () => { state.guideStep = 0; renderGuide(); });
el("btnGuideNext").addEventListener("click", () => {
	if (state.guideStep === 1) openScanDialog();
	else if (state.guideStep === 2) {
		if (scanDialog.open) scanDialog.close();
		state.guideStep = 3;
		renderGuide();
	}
});

// Command pill search + drag-and-drop video upload
el("cmdNewBtn").addEventListener("click", () => openScanDialog());
el("cmdSearch").addEventListener("input", (e) => {
	state.search = e.target.value || "";
	renderSpaceGrid();
});
el("searchForm").addEventListener("submit", (e) => {
	e.preventDefault();
	const q = state.search.trim().toLowerCase();
	const customNames = getCustomNames();
	const hit = state.scenes.find((s) => {
		const title = customNames[s.id] || pickText(s.title, lang);
		return !q || s.id.toLowerCase().includes(q) || title.toLowerCase().includes(q);
	}) || state.scenes[0];
	if (hit) {
		window.location.href = `./workspace.html?scene=${encodeURIComponent(hit.id)}&lang=${lang}`;
	}
});

const pill = el("commandPill");
["dragenter", "dragover"].forEach((evt) => {
	pill.addEventListener(evt, (e) => {
		e.preventDefault();
		pill.classList.add("border-primary");
	});
});
["dragleave", "drop"].forEach((evt) => {
	pill.addEventListener(evt, (e) => {
		e.preventDefault();
		pill.classList.remove("border-primary");
	});
});
pill.addEventListener("drop", (e) => {
	const file = e.dataTransfer?.files?.[0];
	if (file) openScanDialog(file);
});

el("btnRestoreSamples").addEventListener("click", () => {
	saveHiddenIds(HIDDEN_SCENES_KEY, new Set());
	renderSpaceGrid();
});

// Settings segmented controls
el("prefLangZh").addEventListener("click", () => setLang("zh"));
el("prefLangEn").addEventListener("click", () => setLang("en"));
el("prefQualityEco").addEventListener("click", () => { savePrefs({ quality: "eco" }); syncPrefButtons(); });
el("prefQualityHd").addEventListener("click", () => { savePrefs({ quality: "hd" }); syncPrefButtons(); });
el("prefUnitM").addEventListener("click", () => { savePrefs({ unit: "m" }); syncPrefButtons(); });
el("prefUnitCm").addEventListener("click", () => { savePrefs({ unit: "cm" }); syncPrefButtons(); });

// Scan modal bindings
el("btnCloseScan").addEventListener("click", () => scanDialog.close());
el("btnScanCancel").addEventListener("click", () => scanDialog.close());
el("scanModeDemo").addEventListener("click", () => { state.scanMode = "demo"; setScanError(""); updateScanControls(); });
el("scanModeCloud").addEventListener("click", () => { state.scanMode = "cloud"; setScanError(""); updateScanControls(); mountTurnstile(); });
el("scanFileInput").addEventListener("change", (e) => setSelectedVideo(e.target.files?.[0] || null));
el("btnScanSubmit").addEventListener("click", () => {
	if (state.scanMode === "demo") {
		window.location.href = `./workspace.html?scene=${encodeURIComponent(state.defaultSceneId)}&lang=${lang}`;
	} else {
		startCloudUpload();
	}
});

// Rename dialog bindings
el("btnCloseRename").addEventListener("click", () => renameDialog.close());
el("btnRenameCancel").addEventListener("click", () => renameDialog.close());
el("renameForm").addEventListener("submit", (e) => {
	e.preventDefault();
	const val = el("renameInput").value.trim();
	const target = state.pendingRename;
	if (target && val) {
		if (target.type === "scene") {
			saveCustomName(target.id, val);
		} else if (target.type === "upload") {
			const u = state.localUploads.find((x) => x.id === target.id);
			if (u) u.name = val;
		}
		renderSpaceGrid();
	}
	renameDialog.close();
});

// Delete dialog bindings
el("btnCloseDelete").addEventListener("click", () => deleteDialog.close());
el("btnDeleteCancel").addEventListener("click", () => deleteDialog.close());
el("btnDeleteConfirm").addEventListener("click", () => {
	const target = state.pendingDelete;
	if (target) {
		if (target.type === "scene") {
			const hidden = getHiddenIds(HIDDEN_SCENES_KEY);
			hidden.add(target.id);
			saveHiddenIds(HIDDEN_SCENES_KEY, hidden);
		} else if (target.type === "job") {
			const hidden = getHiddenIds(HIDDEN_JOBS_KEY);
			hidden.add(target.id);
			saveHiddenIds(HIDDEN_JOBS_KEY, hidden);
		} else if (target.type === "upload") {
			state.localUploads = state.localUploads.filter((x) => x.id !== target.id);
		}
		renderSpaceGrid();
	}
	deleteDialog.close();
});

boot();
