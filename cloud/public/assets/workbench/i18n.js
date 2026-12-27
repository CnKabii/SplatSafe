/**
 * Stitch v2 bilingual dictionary, local preferences, inline 1.5px SVG icons,
 * distance formatting, native Popover settings controller (with fallback),
 * native <dialog closedby="any"> light-dismiss fallback, and restrained
 * Cloudflare Worker health check.
 */

const PREFS_KEY = "splatsafe_prefs_v2";
const CUSTOM_NAMES_KEY = "splatsafe_custom_names_v1";
const HIDDEN_SCENES_KEY = "splatsafe_hidden_scenes_v1";
const HIDDEN_JOBS_KEY = "splatsafe_hidden_jobs_v1";

function detectDefaultQuality() {
	if (typeof window === "undefined") return "eco";
	const narrow = window.innerWidth < 900;
	const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
	return narrow || coarse ? "eco" : "hd";
}

export function getPrefs() {
	const fallback = {
		lang: "zh",
		quality: detectDefaultQuality(),
		unit: "m",
	};
	try {
		const raw = localStorage.getItem(PREFS_KEY);
		if (!raw) return fallback;
		const parsed = JSON.parse(raw);
		return {
			lang: parsed.lang === "en" ? "en" : "zh",
			quality: parsed.quality === "hd" || parsed.quality === "eco" ? parsed.quality : fallback.quality,
			unit: parsed.unit === "cm" ? "cm" : "m",
		};
	} catch {
		return fallback;
	}
}

export function savePrefs(patch) {
	const next = { ...getPrefs(), ...patch };
	try {
		localStorage.setItem(PREFS_KEY, JSON.stringify(next));
	} catch {
		// Ignore private-mode storage errors
	}
	return next;
}

export function getCustomNames() {
	try {
		const raw = localStorage.getItem(CUSTOM_NAMES_KEY);
		return raw ? JSON.parse(raw) : {};
	} catch {
		return {};
	}
}

export function saveCustomName(id, name) {
	const next = { ...getCustomNames() };
	if (name && name.trim()) next[id] = name.trim();
	else delete next[id];
	try {
		localStorage.setItem(CUSTOM_NAMES_KEY, JSON.stringify(next));
	} catch {
		// ignore
	}
}

export function getHiddenIds(key) {
	try {
		const raw = localStorage.getItem(key);
		const arr = raw ? JSON.parse(raw) : [];
		return new Set(Array.isArray(arr) ? arr : []);
	} catch {
		return new Set();
	}
}

export function saveHiddenIds(key, set) {
	try {
		localStorage.setItem(key, JSON.stringify(Array.from(set)));
	} catch {
		// ignore
	}
}

export { HIDDEN_SCENES_KEY, HIDDEN_JOBS_KEY };

export function getLang() {
	try {
		const sp = new URLSearchParams(window.location.search);
		const q = sp.get("lang");
		if (q === "en" || q === "zh") {
			savePrefs({ lang: q });
			return q;
		}
	} catch {
		// ignore
	}
	return getPrefs().lang;
}

export function setLang(lang) {
	const next = lang === "en" ? "en" : "zh";
	savePrefs({ lang: next });
	try {
		const url = new URL(window.location.href);
		url.searchParams.set("lang", next);
		window.location.href = url.toString();
	} catch {
		window.location.reload();
	}
}

const I18N = {
	zh: {
		brandTitle: "SplatSafe · 燧境",
		guideDesktop: "测绘指南",
		guideMobile: "指南",
		settings: "设置",
		close: "关闭",
		cancel: "取消",
		save: "保存",
		confirm: "确认",
		// Workbench
		heroTitle: "今天检视哪一处空间？",
		searchPlaceholder: "拖入室内环绕视频、输入场景编号或搜索空间…",
		searchPlaceholderMobile: "拖入视频或搜索空间…",
		cap1Title: "3D 高斯泼溅\n室内空间重建",
		cap2Title: "光学语义检视\n关注物品去重",
		cap3Title: "空间关联连线\n过道与出口净宽",
		spacesHeading: "空间项目",
		restoreSamples: "恢复示例",
		renameAction: "重命名项目",
		deleteAction: "删除项目",
		newCardTitle: "新建项目",
		newCardSub: "上传环绕视频 · 重建 3D 空间",
		enter3d: "进入 3D 工作区",
		newScan: "新建扫描",
		// In-card upload / modeling states
		uploadingLabel: (pct) => `正在上传视频 · ${pct}%`,
		uploadingLabelMobile: (pct) => `正在上传 · ${pct}%`,
		modelingLabel: "高斯建模进行中…",
		modelingSub: "3DGS 点云重建",
		modelingFailed: "建模出错",
		// Footer
		footerDesktop: "SPLATSAFE · 燧境空间工作台 · 公开免登录",
		footerMobile: "SPLATSAFE · 公开免登录",
		footerCapture: "拍摄指南卡",
		footerShowcase: "概念展示页",
		// Settings popover / drawer
		settingsTitle: "偏好设置",
		settingsGuestBadge: "访客免登录",
		prefLang: "界面语言",
		prefQuality: "渲染画质",
		prefEco: "轻量",
		prefHd: "高清",
		prefUnit: "测量单位",
		prefMeter: "米",
		prefCm: "厘米",
		cloudLabel: "云端验证",
		cloudChecking: "检测中…",
		cloudOk: "正常运行",
		cloudFault: "检测到异常",
		cloudErrWorker: "Worker · 连接失败",
		cloudErrD1: "D1 数据库 · 未就绪",
		cloudErrR2: "R2 存储 · 未就绪",
		cloudErrModal: "Modal 算力 · 未配置",
		cloudErrTurnstile: "Turnstile · 未配置",
		// Rename & Delete dialogs
		renameTitle: "重命名项目",
		renamePlaceholder: "输入空间名称",
		deleteTitle: "删除项目",
		deleteDesc: (name) => `确定要从当前工作台移除「${name}」吗？演示示例可随时恢复。`,
		deleteBtn: "移除",
		// Scan modal
		scanTitle: "新建空间项目",
		scanSub: "DEMO / CLOUD PIPELINE",
		scanTabDemo: "演示体验（零额度）",
		scanTabCloud: "上传视频（R2 + Modal）",
		scanDemoBanner: "免等待打开已就绪的 3D 语义场景",
		scanDemoBannerSub: "不消耗云端存储与 GPU 额度，适合黑客松现场演示。",
		scanDemoBtn: "进入演示空间",
		scanNameLabel: "项目名称",
		scanNameDefault: "室内巡检实测",
		scanDropTitle: "选择或拖入室内环绕视频",
		scanDropMeta: "单文件 ≤ 50 MiB · 推荐 1080p 30fps / 30–60 秒",
		scanTooLarge: (mb) => `文件大小 ${mb} MiB 超过单文件 50 MiB 上限，请裁剪或压缩后再试。`,
		scanNeedFile: "请先选择一个视频文件（mp4 / mov / webm）。",
		scanTurnstileHint: "请先完成 Cloudflare Turnstile 人机验证。",
		scanNoTurnstile: "当前环境未返回 Turnstile sitekey，暂不可发起云端上传。",
		scanStartUpload: "上传并开始建模",
		scanStarting: "提交中…",
		// Guide
		guideStep1Pill: "第 1 步 / 共 3 步",
		guideStep1Title: "新建或拖入空间视频",
		guideStep1Body: "点击「新建项目」或直接将室内环绕视频拖入上方输入框，即可触发上传与高斯建模卡片。",
		guideStep1Btn: "打开新建项目",
		guideStep2Pill: "第 2 步 / 共 3 步",
		guideStep2Title: "零额度体验演示场景",
		guideStep2Body: "在新建弹窗的「演示体验」下点击「进入演示空间」，无需等待即可进入交互式 3DGS 场景。",
		guideStep2Btn: "下一步",
		guideStep3Pill: "第 3 步 / 共 3 步",
		guideStep3Title: "进入 3D 空间检视",
		guideStep3Body: "点击高亮的「室内消防检视演示空间」卡片，查看 4 处去重物品、关联虚线与自由漫游视角。",
		guideStep3Btn: "进入 3D 工作区",
		guideSkip: "跳过",
		// Workspace
		backToWorkbench: "返回工作台",
		splatsUnit: "高斯点",
		itemsTitle: "空间物品",
		uniqueItems: (n) => `已去重 ${n} 项`,
		uncalibratedBadge: "未标定尺度",
		relationsTitle: "空间关联",
		relUncalibrated: "相对位置",
		toggleInspector: "切换物品面板",
		loadingSplat: (tier, pct) => `加载 3DGS（${tier === "hd" ? "高清" : "轻量"}）· ${Math.round(pct * 100)}%`,
		switchingLod: (tier) => `切换至${tier === "hd" ? "高清" : "轻量"}…`,
		toolSemantic: "语义分离",
		toolSemanticDisabled: "当前场景无语义标注层",
		toolWireframe: "结构网格",
		toolLinks: "空间连线",
		toolReset: "重置视角",
		toolShare: "分享链接",
		copiedOk: "分享链接已复制",
		copiedErr: "复制失败，请手动复制地址栏链接",
		webglErr: "当前浏览器无法创建 WebGL 2 上下文，无法渲染 3D 高斯泼溅场景。",
		loadErr: "场景加载失败：",
	},
	en: {
		brandTitle: "SPLATSAFE",
		guideDesktop: "Field guide",
		guideMobile: "Guide",
		settings: "Settings",
		close: "Close",
		cancel: "Cancel",
		save: "Save",
		confirm: "Confirm",
		// Workbench
		heroTitle: "Which space are we inspecting?",
		searchPlaceholder: "Drop a room scan video, paste a scene ID, or search spaces...",
		searchPlaceholderMobile: "Drop video or search spaces...",
		cap1Title: "3D Gaussian Splats\nfor indoor spaces",
		cap2Title: "Semantic audit &\ndeduplicated items",
		cap3Title: "Spatial links &\negress clearance",
		spacesHeading: "Spaces",
		restoreSamples: "Restore samples",
		renameAction: "Rename project",
		deleteAction: "Delete project",
		newCardTitle: "New project",
		newCardSub: "Upload walkthrough video · Build 3D space",
		enter3d: "Open 3D Workspace",
		newScan: "New scan",
		// In-card upload / modeling states
		uploadingLabel: (pct) => `UPLOADING VIDEO · ${pct}%`,
		uploadingLabelMobile: (pct) => `UPLOADING · ${pct}%`,
		modelingLabel: "GAUSSIAN MODELING...",
		modelingSub: "3DGS RECONSTRUCTION",
		modelingFailed: "MODELING FAILED",
		// Footer
		footerDesktop: "SPLATSAFE · PUBLIC NO-LOGIN WORKSPACE",
		footerMobile: "SPLATSAFE · Public No-Login",
		footerCapture: "Capture Card",
		footerShowcase: "Showcase",
		// Settings popover / drawer
		settingsTitle: "Settings",
		settingsGuestBadge: "GUEST",
		prefLang: "Language",
		prefQuality: "Splat render",
		prefEco: "Eco",
		prefHd: "Full",
		prefUnit: "Units",
		prefMeter: "m",
		prefCm: "cm",
		cloudLabel: "Cloud status",
		cloudChecking: "Checking…",
		cloudOk: "Running normally",
		cloudFault: "Issue detected",
		cloudErrWorker: "Worker · Connection failed",
		cloudErrD1: "D1 database · Unavailable",
		cloudErrR2: "R2 storage · Unavailable",
		cloudErrModal: "Modal GPU · Not configured",
		cloudErrTurnstile: "Turnstile · Not configured",
		// Rename & Delete dialogs
		renameTitle: "Rename project",
		renamePlaceholder: "Enter space name",
		deleteTitle: "Delete project",
		deleteDesc: (name) => `Remove "${name}" from this workbench? Demo spaces can be restored anytime.`,
		deleteBtn: "Remove",
		// Scan modal
		scanTitle: "New Space Project",
		scanSub: "DEMO / CLOUD PIPELINE",
		scanTabDemo: "Instant Demo (0 quota)",
		scanTabCloud: "Upload Video (R2 + Modal)",
		scanDemoBanner: "Open a pre-baked 3D semantic scene instantly",
		scanDemoBannerSub: "Uses zero cloud storage or GPU quota — ideal for live demos.",
		scanDemoBtn: "Open Demo Space",
		scanNameLabel: "Project name",
		scanNameDefault: "Room scan test",
		scanDropTitle: "Select or drop a room walkthrough video",
		scanDropMeta: "Max 50 MiB per file · 1080p 30fps / 30–60s recommended",
		scanTooLarge: (mb) => `File size (${mb} MiB) exceeds the 50 MiB cap. Please trim or compress first.`,
		scanNeedFile: "Please choose a video file (mp4 / mov / webm).",
		scanTurnstileHint: "Please complete the Cloudflare Turnstile check first.",
		scanNoTurnstile: "Turnstile sitekey is unavailable from /api/health; uploads are disabled.",
		scanStartUpload: "Upload & start modeling",
		scanStarting: "Starting…",
		// Guide
		guideStep1Pill: "Step 1 / 3",
		guideStep1Title: "Add or drop a room video",
		guideStep1Body: "Click New project or drop a walkthrough video directly into the search bar to see live upload and modeling cards.",
		guideStep1Btn: "Open New project",
		guideStep2Pill: "Step 2 / 3",
		guideStep2Title: "Try the instant demo",
		guideStep2Body: "Under Instant Demo, click Open Demo Space to inspect a baked 3DGS room without waiting.",
		guideStep2Btn: "Next",
		guideStep3Pill: "Step 3 / 3",
		guideStep3Title: "Inspect in 3D",
		guideStep3Body: "Click the highlighted Campus Fire Audit Room card to explore 4 deduplicated items and relation lines.",
		guideStep3Btn: "Open 3D Workspace",
		guideSkip: "Skip",
		// Workspace
		backToWorkbench: "Workbench",
		splatsUnit: "splats",
		itemsTitle: "Spatial Items",
		uniqueItems: (n) => `${n} unique`,
		uncalibratedBadge: "Uncalibrated",
		relationsTitle: "Spatial Relations",
		relUncalibrated: "Relative",
		toggleInspector: "Toggle items panel",
		loadingSplat: (tier, pct) => `Loading 3DGS (${tier === "hd" ? "Full" : "Eco"}) · ${Math.round(pct * 100)}%`,
		switchingLod: (tier) => `Switching to ${tier === "hd" ? "Full" : "Eco"}…`,
		toolSemantic: "Semantic mask",
		toolSemanticDisabled: "No semantic layer on this scene",
		toolWireframe: "Structure grid",
		toolLinks: "Relation lines",
		toolReset: "Reset camera",
		toolShare: "Copy share link",
		copiedOk: "Share link copied",
		copiedErr: "Copy failed — copy the URL manually",
		webglErr: "WebGL 2 is unavailable in this browser, so the 3D Gaussian Splat scene cannot render.",
		loadErr: "Failed to load scene: ",
	},
};

export function t(key, lang = getLang()) {
	const dict = I18N[lang === "en" ? "en" : "zh"];
	return dict[key] !== undefined ? dict[key] : I18N.zh[key];
}

export function pickText(obj, lang = getLang()) {
	if (typeof obj === "string") return obj;
	if (!obj || typeof obj !== "object") return "";
	return obj[lang === "en" ? "en" : "zh"] || obj.zh || obj.en || "";
}

const ICONS = {
	plus: '<path d="M12 5v14M5 12h14"/>',
	arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
	arrowLeft: '<path d="M19 12H5M11 18l-6-6 6-6"/>',
	guide: '<path d="M2 7l10-4 10 4-10 4L2 7z"/><path d="M6 9v5c0 2 3 3.5 6 3.5s6-1.5 6-3.5V9"/>',
	sliders: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2" fill="currentColor" stroke="none"/><circle cx="16" cy="12" r="2" fill="currentColor" stroke="none"/><circle cx="10" cy="18" r="2" fill="currentColor" stroke="none"/>',
	close: '<path d="M18 6L6 18M6 6l12 12"/>',
	edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
	trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
	grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
	book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16z"/><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>',
	orbit: '<ellipse cx="12" cy="12" rx="9" ry="4"/><path d="M12 3c2.5 2.5 4 5.6 4 9s-1.5 6.5-4 9c-2.5-2.5-4-5.6-4-9s1.5-6.5 4-9z"/>',
	terminal: '<path d="M4 7l5 5-5 5M12 17h8"/>',
	translate: '<path d="M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/>',
	sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>',
	ruler: '<path d="M21 8l-5-5L3 16l5 5L21 8z"/><path d="M14 5l2 2M11 8l2 2M8 11l2 2"/>',
	focus: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2"/>',
	layers: '<path d="M12 3l9 4.5-9 4.5-9-4.5L12 3z"/><path d="M3 12l9 4.5 9-4.5"/><path d="M3 16.5L12 21l9-4.5"/>',
	bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>',
	flame: '<path d="M12 3c1 3 5 5 5 10a5 5 0 1 1-10 0c0-2.4 1.3-4.2 2.4-5.4.1 1.6 1.2 2.6 2.1 2.9-.3-2.4-.2-5 .5-7.5z"/>',
	shield: '<path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z"/><path d="M9.5 12l2 2 3.5-4"/>',
	door: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17"/><path d="M3 21h18"/><circle cx="14.5" cy="12" r=".9"/>',
	wireframe: '<path d="M12 2l8 4.5v11L12 22l-8-4.5v-11L12 2z"/><path d="M12 12l8-4.5M12 12v10M12 12L4 7.5"/>',
	links: '<circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="6" r="2.5"/><path d="M7 16.5L17 7.5" stroke-dasharray="3 2"/>',
	reset: '<path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4"/><circle cx="12" cy="12" r="2.5"/>',
	share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.3 10.9l7.4-4.2M8.3 13.1l7.4 4.2"/>',
	video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>',
	camera: '<path d="M4 8h3l2-2h6l2 2h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.2"/>',
	check: '<path d="M5 12.5l4.2 4.2L19 7"/>',
};

export function icon(name, size = 18) {
	const paths = ICONS[name] || ICONS.focus;
	return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

export function formatDistance(meters, calibrated, unit = "m", lang = "zh") {
	if (!calibrated || !Number.isFinite(meters)) {
		return t("relUncalibrated", lang);
	}
	if (unit === "cm") {
		return `${Math.round(meters * 100)} cm`;
	}
	return `${meters.toFixed(2)} m`;
}

export function distance3D(a, b) {
	if (!Array.isArray(a) || !Array.isArray(b)) return NaN;
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function fmtBytes(bytes) {
	const n = Number(bytes) || 0;
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
	return `${(n / (1024 * 1024)).toFixed(0)} MB`;
}

export function escapeHtml(str) {
	return String(str ?? "").replace(/[&<>"']/g, (c) => ({
		"&": "&amp;",
		"<": "&lt;",
		">": "&gt;",
		'"': "&quot;",
		"'": "&#39;",
	})[c]);
}

/**
 * Light-dismiss fallback for browsers without native <dialog closedby="any">.
 */
export function installDialogLightDismiss(dialog) {
	if (!dialog) return;
	if (!("closedBy" in HTMLDialogElement.prototype)) {
		dialog.addEventListener("click", (event) => {
			if (event.target !== dialog) return;
			const rect = dialog.getBoundingClientRect();
			const inside =
				rect.top <= event.clientY &&
				event.clientY <= rect.top + rect.height &&
				rect.left <= event.clientX &&
				event.clientX <= rect.left + rect.width;
			if (!inside) dialog.close();
		});
	}
}

export async function fetchCloudHealth() {
	try {
		const res = await fetch("/api/health", { cache: "no-store" });
		if (!res.ok) return { ok: false, reasonKey: "cloudErrWorker" };
		const health = await res.json().catch(() => null);
		if (!health || !health.ok) return { ok: false, reasonKey: "cloudErrWorker" };
		if (health.d1 !== "ok") return { ok: false, reasonKey: "cloudErrD1", health };
		if (!health.r2_configured) return { ok: false, reasonKey: "cloudErrR2", health };
		if (!health.modal_configured) return { ok: false, reasonKey: "cloudErrModal", health };
		if (!health.turnstile_configured) return { ok: false, reasonKey: "cloudErrTurnstile", health };
		return { ok: true, health };
	} catch {
		return { ok: false, reasonKey: "cloudErrWorker" };
	}
}

export function renderCloudVerifyCard(container, status, lang = getLang()) {
	if (!container) return;
	if (!status) {
		container.innerHTML = `
			<div class="flex items-center justify-between gap-gutter-sm">
				<span class="inline-flex items-center gap-gutter-sm min-w-0">
					<span class="w-2 h-2 rounded-full bg-ink-muted shrink-0" aria-hidden="true"></span>
					<span class="font-body text-body-md text-on-surface whitespace-nowrap">${escapeHtml(t("cloudLabel", lang))}</span>
				</span>
				<span class="font-label text-label-sm text-ink-muted whitespace-nowrap shrink-0">${escapeHtml(t("cloudChecking", lang))}</span>
			</div>`;
		return;
	}
	if (status.ok) {
		container.innerHTML = `
			<div class="flex items-center justify-between gap-gutter-sm">
				<span class="inline-flex items-center gap-gutter-sm min-w-0">
					<span class="w-2 h-2 rounded-full bg-safe ring-4 ring-safe/15 shrink-0" aria-hidden="true"></span>
					<span class="font-body text-body-md text-on-surface whitespace-nowrap">${escapeHtml(t("cloudLabel", lang))}</span>
				</span>
				<span class="font-label text-label-sm font-medium text-safe whitespace-nowrap shrink-0">${escapeHtml(t("cloudOk", lang))}</span>
			</div>`;
		return;
	}
	container.innerHTML = `
		<div class="flex flex-col gap-gutter-xs">
			<div class="flex items-center justify-between gap-gutter-sm">
				<span class="inline-flex items-center gap-gutter-sm min-w-0">
					<span class="w-2 h-2 rounded-full bg-error ring-4 ring-error/15 shrink-0" aria-hidden="true"></span>
					<span class="font-body text-body-md text-on-surface whitespace-nowrap">${escapeHtml(t("cloudLabel", lang))}</span>
				</span>
				<span class="font-label text-label-sm font-medium text-error whitespace-nowrap shrink-0">${escapeHtml(t("cloudFault", lang))}</span>
			</div>
			<p class="font-label text-label-sm text-on-surface-variant pl-4">${escapeHtml(t(status.reasonKey || "cloudErrWorker", lang))}</p>
		</div>`;
}

/**
 * Shared native Popover API controller for the top-right Settings popover
 * (desktop) / bottom-sheet drawer (mobile), with graceful fallback when
 * Popover API is unavailable.
 */
export function bindSettingsPopover({ trigger, popover, closeBtn, onOpen }) {
	if (!trigger || !popover) return { close: () => {} };

	const nativeSupported = Object.hasOwn(HTMLElement.prototype, "popover");
	const IDLE_CLS = "inline-flex items-center justify-center w-[44px] h-[44px] rounded-full bg-surface-container/90 border border-outline-variant text-on-surface-variant hover:text-on-surface hover:border-outline transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary shrink-0";
	const OPEN_CLS = "inline-flex items-center justify-center w-[44px] h-[44px] rounded-full bg-primary text-on-primary ring-2 ring-secondary/50 transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary shrink-0";

	let scrim = null;

	const syncTrigger = (isOpen) => {
		trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
		trigger.className = isOpen ? OPEN_CLS : IDLE_CLS;
	};

	const close = () => {
		if (nativeSupported) {
			try {
				if (popover.matches(":popover-open")) popover.hidePopover();
			} catch {
				// ignore
			}
		} else {
			popover.removeAttribute("data-open");
			if (scrim) {
				scrim.remove();
				scrim = null;
			}
			syncTrigger(false);
		}
	};

	syncTrigger(false);

	if (nativeSupported) {
		popover.addEventListener("toggle", (e) => {
			const open = e.newState === "open";
			syncTrigger(open);
			if (open && typeof onOpen === "function") onOpen();
		});
		if (closeBtn) closeBtn.addEventListener("click", close);
	} else {
		// Remove popovertarget so browser doesn't double-handle
		trigger.removeAttribute("popovertarget");
		const openFallback = () => {
			popover.setAttribute("data-open", "true");
			scrim = document.createElement("div");
			scrim.className = "ss-popover-scrim";
			scrim.addEventListener("click", close);
			document.body.appendChild(scrim);
			syncTrigger(true);
			if (typeof onOpen === "function") onOpen();
		};
		trigger.addEventListener("click", () => {
			if (popover.getAttribute("data-open") === "true") close();
			else openFallback();
		});
		if (closeBtn) closeBtn.addEventListener("click", close);
		document.addEventListener("keydown", (e) => {
			if (e.key === "Escape" && popover.getAttribute("data-open") === "true") close();
		});
	}

	return { close };
}
