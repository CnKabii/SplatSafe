/**
 * Master choreography for SplatSafe 3-transition exhibition showcase.
 * Coordinates:
 *  - Authentic >=2000ms AF bellows preloader (preloader.js)
 *  - Smooth Lenis scroll synced with GSAP ScrollTrigger
 *  - 3 pinned ScrollTrigger acts driving WebGL2 SplatEngine uniforms
 *  - 3D->2D semantic reticle projection with viewport clamping & anti-overlap relaxation
 *  - Optional settled-room drag orbit (never hijacks scroll wheel)
 *  - Replay Intro, chapter rail, and optical cursor
 */

import * as THREE from "../vendor/three.module.min.js";
import { createPreloader } from "./preloader.js?v=15";
import { SEMANTIC_ITEMS } from "./scenes.js?v=14";
import { SplatEngine } from "./splat-engine.js?v=16";

const isZh = document.documentElement.lang.toLowerCase().startsWith("zh");
const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const isMobileInit = window.innerWidth < 900;
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

const COPY = isZh
	? {
			planeChip: (n) => `平面高斯 · ${n.toLocaleString("zh-CN")}`,
			fieldChip: (n) => `精密重建 · ${n.toLocaleString("zh-CN")}`,
			fieldChipPreview: (n) => `预览 · ${n.toLocaleString("zh-CN")} · 高清加载中`,
			fieldLoading: (p) => `正在加载 3DGS · ${Math.round(p * 100)}%`,
			roomChipAssemble: "远景椭圆汇聚中",
			roomChipScan: "语义扫描中",
			roomChipDone: "语义标注完成 · 2 项隐患 / 3 项正常",
			roomLoading: (p) => `正在加载房间 · ${Math.round(p * 100)}%`,
	  }
	: {
			planeChip: (n) => `PLANE · ${n.toLocaleString("en-US")} SPLATS`,
			fieldChip: (n) => `PRECISION · ${n.toLocaleString("en-US")} SPLATS`,
			fieldChipPreview: (n) => `PREVIEW · ${n.toLocaleString("en-US")} · UPGRADING HD`,
			fieldLoading: (p) => `LOADING 3DGS · ${Math.round(p * 100)}%`,
			roomChipAssemble: "ELLIPSOIDS CONVERGING",
			roomChipScan: "SEMANTIC SCAN ACTIVE",
			roomChipDone: "AUDITED · 2 HAZARD / 3 SAFE",
			roomLoading: (p) => `LOADING ROOM · ${Math.round(p * 100)}%`,
	  };

/* ----------------------------------------------------------
 * 1. Initialize Preloader + WebGL2 Engine
 * ---------------------------------------------------------- */
const preloader = createPreloader({ isZh, prefersReduced });
const glCanvas = document.getElementById("glCanvas");
const engine = new SplatEngine(glCanvas, { isMobile: isMobileInit, prefersReduced });
preloader.setProgress(22);

// Register GSAP ScrollTrigger & smooth scroll
const gsap = window.gsap;
const ScrollTrigger = window.ScrollTrigger;
gsap.registerPlugin(ScrollTrigger);

let lenis = null;
if (!prefersReduced && typeof window.Lenis === "function") {
	lenis = new window.Lenis({ lerp: 0.085, smoothWheel: true });
	lenis.on("scroll", () => {
		engine.markScrollActivity();
		ScrollTrigger.update();
	});
	gsap.ticker.add((time) => lenis.raf(time * 1000));
	gsap.ticker.lagSmoothing(0);
	lenis.stop(); // locked during preloader
}
window.addEventListener("scroll", () => engine.markScrollActivity(), { passive: true });

/* ----------------------------------------------------------
 * 2. Prepare Hero Reveal & DOM References
 * ---------------------------------------------------------- */
const heroLines = document.querySelectorAll(".hero-title .line-inner");
const heroFades = [".hero-copy .kicker", ".hero-sub", ".hero-foot", ".site-header", ".chapter-rail"];
if (!prefersReduced) {
	gsap.set(heroLines, { yPercent: 108, opacity: 0 });
	gsap.set(heroFades, { opacity: 0, y: 14 });
}

const planeChip = document.getElementById("planeChip");
const fieldChip = document.getElementById("fieldChip");
const roomChip = document.getElementById("roomChip");
const roomChipWrap = document.getElementById("roomChipWrap");
const reticleLayer = document.getElementById("reticleLayer");
const semanticLegend = document.getElementById("semanticLegend");
const roomDragSurface = document.getElementById("roomDragSurface");
const railButtons = Array.from(document.querySelectorAll(".rail-jump"));

// Build semantic reticle pin & tag nodes dynamically once scenes-meta.json loads
let reticleNodes = [];
let legendButtons = [];

function buildSemanticUi(items) {
	reticleLayer.innerHTML = "";
	if (semanticLegend) semanticLegend.innerHTML = "";
	reticleNodes = items.map((item) => {
		const text = isZh ? item.zh : item.en;

		const pin = document.createElement("div");
		pin.className = "reticle-pin";
		pin.dataset.tone = item.tone;
		pin.innerHTML = `<div class="reticle-box"><i></i><i></i><i></i><i></i></div>`;

		const tag = document.createElement("div");
		tag.className = "reticle-tag";
		tag.dataset.tone = item.tone;
		tag.innerHTML = `<span class="tag-dot" aria-hidden="true"></span><span>${text.name}</span><span class="tag-status">${text.status}</span>`;

		reticleLayer.append(pin, tag);

		return {
			item,
			pin,
			tag,
			anchor: new THREE.Vector3(item.pos[0], item.pos[1], item.pos[2]),
			diag: item.pos[0] * 0.68 - item.pos[2] * 0.72 + 1.4,
		};
	});

	legendButtons = [];
	if (semanticLegend) {
		for (const item of items) {
			const text = isZh ? item.zh : item.en;
			const btn = document.createElement("button");
			btn.type = "button";
			btn.className = "legend-item";
			btn.dataset.tone = item.tone;
			btn.dataset.semId = String(item.id);
			btn.innerHTML = `<i aria-hidden="true"></i><span>${text.name}</span>`;
			btn.addEventListener("pointerenter", () => setFocusItem(item.id));
			btn.addEventListener("pointerleave", () => setFocusItem(0));
			btn.addEventListener("click", () => {
				setFocusItem(engine.state.roomFocusId === item.id ? 0 : item.id);
			});
			semanticLegend.appendChild(btn);
			legendButtons.push(btn);
		}
	}
}

buildSemanticUi(SEMANTIC_ITEMS);

function setFocusItem(id) {
	gsap.to(engine.state, { roomFocusId: id, duration: 0.28, ease: "power2.out" });
	for (const btn of legendButtons) {
		btn.classList.toggle("is-active", Number(btn.dataset.semId) === id);
	}
}

/* ----------------------------------------------------------
 * 3. Live 3D -> 2D Semantic Reticle Projection + Anti-Overlap
 * ---------------------------------------------------------- */
const tmpV = new THREE.Vector3();
let act3Progress = 0;
let roomInView = false;

function projectReticles() {
	if (!engine.useWebGL) return;
	const roomOp = engine.state.roomFadeIn * engine.state.roomEndFade;
	const showLayer = roomInView && engine.state.roomScanActive > 0.2 && roomOp > 0.25;
	reticleLayer.classList.toggle("is-visible", showLayer);
	if (!showLayer) return;

	const w = window.innerWidth;
	const h = window.innerHeight;
	const padX = Math.max(12, w * 0.022);
	const rightPad = w < 900 ? 22 : padX + 12;
	const topMin = w < 900 ? 185 : 86;
	const botMax = h - (w < 900 ? 150 : 96);

	const placed = [];

	for (const node of reticleNodes) {
		const scannedPast = engine.state.roomScanPos >= node.diag - 0.12;
		const vis = scannedPast ? 1 : 0;

		tmpV.copy(node.anchor).project(engine.camera);
		const offscreen = tmpV.z > 1 || tmpV.z < -1;
		if (!vis || offscreen) {
			node.pin.style.opacity = "0";
			node.tag.style.opacity = "0";
			continue;
		}

		const sx = (tmpV.x * 0.5 + 0.5) * w;
		const sy = (-tmpV.y * 0.5 + 0.5) * h;

		node.pin.style.opacity = "1";
		node.pin.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;

		// Measure tag dimensions loosely for clamping
		const tagW = node.tag.offsetWidth || 152;
		const tagH = node.tag.offsetHeight || 28;
		const tx = clamp(sx - tagW * 0.5, padX, w - tagW - rightPad);
		const preferredY = sy - (w < 900 ? 32 : 42) - tagH;
		const ty = clamp(preferredY, topMin, botMax - tagH);

		placed.push({ node, tx, ty, w: tagW, h: tagH });
	}

	// Simple vertical anti-overlap relaxation (2 passes keep tags crisp & separate)
	placed.sort((a, b) => a.ty - b.ty);
	for (let pass = 0; pass < 2; pass++) {
		for (let i = 0; i < placed.length; i++) {
			for (let j = i + 1; j < placed.length; j++) {
				const a = placed[i];
				const b = placed[j];
				const overlapX = a.tx < b.tx + b.w + 8 && a.tx + a.w + 8 > b.tx;
				const overlapY = a.ty < b.ty + b.h + 6 && a.ty + a.h + 6 > b.ty;
				if (overlapX && overlapY) {
					const push = (a.ty + a.h + 6) - b.ty;
					b.ty = clamp(b.ty + push, topMin, botMax - b.h);
				}
			}
		}
	}

	for (const p of placed) {
		p.node.tag.style.opacity = "1";
		p.node.tag.style.transform = `translate3d(${p.tx.toFixed(1)}px, ${p.ty.toFixed(1)}px, 0)`;
	}
}

/* ----------------------------------------------------------
 * 4. Three Pinned ScrollTrigger Acts
 * ---------------------------------------------------------- */
function setActiveChapter(idx) {
	railButtons.forEach((b, i) => {
		b.classList.toggle("is-active", i === idx);
		b.setAttribute("aria-current", i === idx ? "step" : "false");
	});
}

// ACT I: Flat 3DGS Plane -> Enlarge & Sparsify -> Zoom In -> Gaps Unveil Layer B
const st = engine.state;
const tl1 = gsap.timeline({
	scrollTrigger: {
		trigger: "#act-plane",
		start: "top top",
		end: "+=1550",
		pin: true,
		anticipatePin: 1,
		scrub: 0.45,
		onEnter: () => setActiveChapter(0),
		onEnterBack: () => setActiveChapter(0),
		onUpdate: () => {
			if (planeChip && engine.activePlaneCount) {
				planeChip.textContent = COPY.planeChip(engine.activePlaneCount);
			}
		},
	},
});

tl1
	// t=0.02..0.24: Hero copy exits cleanly
	.to([".hero-copy", ".hero-foot"], { opacity: 0, y: -26, duration: 0.22, ease: "power2.in" }, 0.02)
	// t=0.03..0.29: Thin out BEFORE full enlargement so icon never clumps
	.to(st, { planeKeepRatio: 0.055, duration: 0.26, ease: "power3.out" }, 0.03)
	// t=0.04..0.42: Flat plane lifts into balanced 3D spheres
	.to(
		st,
		{
			planeSizeMul: 4.4,
			planeSphereMode: 1.0,
			planeDepthSpread: 1.0,
			duration: 0.38,
			ease: "power2.inOut",
		},
		0.04,
	)
	// t=0.42..1.00: Camera pushes forward as spheres begin parting radially
	.to(
		st,
		{
			planeCamZ: 2.1,
			planeGapOpen: 0.88,
			duration: 0.58,
			ease: "power2.inOut",
		},
		0.42,
	)
	// t=0.54..1.00: Layer B backlit sphere field peeks through parting gaps
	.to(st, { fieldFadeIn: 0.65, duration: 0.46, ease: "power2.inOut" }, 0.54);

function refreshFieldChip() {
	if (!fieldChip) return;
	if (engine.activeFieldCount <= 0) {
		fieldChip.textContent = COPY.fieldLoading(engine.fieldLoadPct || 0);
	} else if (engine.fieldTier === "lod0") {
		fieldChip.textContent = COPY.fieldChipPreview(engine.activeFieldCount);
	} else {
		fieldChip.textContent = COPY.fieldChip(engine.activeFieldCount);
	}
}

function refreshRoomChip() {
	if (!roomChip) return;
	if (engine.activeRoomCount <= 0) {
		roomChip.textContent = COPY.roomLoading(engine.roomLoadPct || 0);
		roomChipWrap.classList.remove("is-safe");
	} else if (act3Progress < 0.42) {
		roomChip.textContent = COPY.roomChipAssemble;
		roomChipWrap.classList.remove("is-safe");
	} else if (act3Progress < 0.72) {
		roomChip.textContent = COPY.roomChipScan;
		roomChipWrap.classList.remove("is-safe");
	} else {
		roomChip.textContent = COPY.roomChipDone;
		roomChipWrap.classList.add("is-safe");
	}
}

// ACT II: Multi-Scale Sphere Field -> Precision Escalation -> 3DGS Architectural Model
const beat2a = document.getElementById("beatFieldA");
const beat2b = document.getElementById("beatFieldB");

// Bridge 1->2: fills the exact 100svh slide-in between #act-plane unpin and #act-field pin
const beat2aGate = { in: 0, out: 1 };
const renderBeat2a = () => {
	if (!beat2a) return;
	beat2a.style.opacity = (beat2aGate.in * beat2aGate.out).toFixed(3);
	const dy = (1 - beat2aGate.in) * 20 - (1 - beat2aGate.out) * 20;
	beat2a.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
};

const bridge12 = gsap.timeline({
	scrollTrigger: {
		trigger: "#act-field",
		start: "top bottom",
		end: "top top",
		scrub: 0.45,
	},
});

bridge12
	.to(st, { planeGapExtra: 1.0, duration: 0.80, ease: "power1.inOut" }, 0.0)
	.to(st, { planeOpacity: 0.0, duration: 0.72, ease: "power2.inOut" }, 0.0)
	.to(st, { fieldFadeBoost: 0.35, duration: 0.78, ease: "power1.out" }, 0.0)
	.to(st, { camBlendAB: 1.0, duration: 1.0, ease: "power1.inOut" }, 0.0)
	.to(beat2aGate, { in: 1, duration: 0.45, ease: "power2.out", onUpdate: renderBeat2a }, 0.55);

const tl2 = gsap.timeline({
	scrollTrigger: {
		trigger: "#act-field",
		start: "top top",
		end: "+=2500",
		pin: true,
		anticipatePin: 1,
		scrub: 0.5,
		onEnter: () => setActiveChapter(1),
		onEnterBack: () => setActiveChapter(1),
		onUpdate: refreshFieldChip,
	},
});

tl2
	// Beat 1 uses multiplicative gate so bridge12 & tl2 never conflict on instant jumps
	.to(beat2aGate, { out: 0, duration: 0.14, ease: "power2.in", onUpdate: renderBeat2a }, 0.18)
	// Precision ramp & curved convergence (0.06..0.56) so model settles clearly early
	.to(
		st,
		{
			fieldPrecision: 1.0,
			fieldMorph: 1.0,
			fieldSphereMix: 0.0,
			fieldYaw: -0.74,
			fieldPitch: 0.32,
			fieldDist: isMobileInit ? 8.8 : 5.75,
			duration: 0.50,
			ease: "power2.inOut",
		},
		0.06,
	)
	// Beat 2: converged high-precision 3DGS architectural study model
	.to(beat2b, { opacity: 1, y: 0, duration: 0.14, ease: "power2.out" }, 0.40)
	// Subtle inspection orbit
	.to(
		st,
		{
			fieldYaw: -0.44,
			fieldPitch: 0.38,
			duration: 0.30,
			ease: "power1.inOut",
		},
		0.58,
	)
	// Clean text exit before bridge23 sweeps to Act III
	.to(beat2b, { opacity: 0, y: -18, duration: 0.12, ease: "power2.in" }, 0.86);

// ACT III: Distant Ellipsoids Converge -> Room Scene -> Volumetric Scan -> Semantic Classification
const beat3a = document.getElementById("beatRoomA");
const beat3b = document.getElementById("beatRoomB");

// Track settled orbit offsets so user dragging stays smooth
let dragYawOffset = 0;
let dragPitchOffset = 0;
let baseRoomYaw = -0.62;
let baseRoomPitch = 0.35;

// Bridge 2->3: continuous crossfade across the 100svh slide-in between #act-field and #act-room
const beat3aGate = { in: 0, out: 1 };
const renderBeat3a = () => {
	if (!beat3a) return;
	beat3a.style.opacity = (beat3aGate.in * beat3aGate.out).toFixed(3);
	const dy = (1 - beat3aGate.in) * 20 - (1 - beat3aGate.out) * 18;
	beat3a.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
};

const bridge23 = gsap.timeline({
	scrollTrigger: {
		trigger: "#act-room",
		start: "top bottom",
		end: "top top",
		scrub: 0.45,
	},
});

bridge23
	.to(st, { fieldFadeOut: 0.0, duration: 0.58, ease: "power2.inOut" }, 0.0)
	.to(st, { camBlendBC: 1.0, duration: 1.0, ease: "power1.inOut" }, 0.0)
	.to(st, { roomFadeIn: 1.0, duration: 0.62, ease: "power2.out" }, 0.26)
	.to(st, { roomConvergeIntro: 0.18, duration: 0.70, ease: "power1.out" }, 0.30)
	.to(beat3aGate, { in: 1, duration: 0.42, ease: "power2.out", onUpdate: renderBeat3a }, 0.58);

const tl3 = gsap.timeline({
	scrollTrigger: {
		trigger: "#act-room",
		start: "top top",
		end: "+=3400",
		pin: true,
		anticipatePin: 1,
		scrub: 0.5,
		onEnter: () => {
			roomInView = true;
			setActiveChapter(2);
		},
		onEnterBack: () => {
			roomInView = true;
			setActiveChapter(2);
		},
		onLeave: () => {
			roomInView = false;
			roomDragSurface.classList.remove("is-active");
			semanticLegend.classList.remove("is-visible");
			reticleLayer.classList.remove("is-visible");
		},
		onLeaveBack: () => {
			roomInView = false;
			roomDragSurface.classList.remove("is-active");
			semanticLegend.classList.remove("is-visible");
			reticleLayer.classList.remove("is-visible");
		},
		onUpdate: (self) => {
			act3Progress = self.progress;
			const settled = act3Progress > 0.72;
			roomDragSurface.classList.toggle("is-active", settled);
			semanticLegend.classList.toggle("is-visible", act3Progress > 0.68);
			refreshRoomChip();
			// Keep user's gentle orbit additive to scroll sweep
			st.roomYaw = baseRoomYaw + dragYawOffset;
			st.roomPitch = clamp(baseRoomPitch + dragPitchOffset, 0.1, 1.05);
		},
	},
});

const orbitProxy = { yaw: -0.62, pitch: 0.35 };
tl3
	// Room fade-in & beat3a entrance already handled by bridge23
	.to(
		st,
		{
			roomConvergeMain: 0.82,
			roomDist: isMobileInit ? 9.4 : 7.55,
			duration: 0.40,
			ease: "power2.out",
		},
		0.0,
	)
	.to(beat3aGate, { out: 0, duration: 0.1, ease: "power2.in", onUpdate: renderBeat3a }, 0.36)
	// Volumetric optical scan wave sweeping across the assembled room (0.42..0.74)
	.to(st, { roomScanActive: 1.0, duration: 0.06 }, 0.41)
	.to(
		st,
		{
			roomScanPos: 4.5,
			duration: 0.32,
			ease: "power1.inOut",
		},
		0.42,
	)
	.to(
		orbitProxy,
		{
			yaw: -0.46,
			pitch: 0.33,
			duration: 0.56,
			ease: "power1.inOut",
			onUpdate: () => {
				baseRoomYaw = orbitProxy.yaw;
				baseRoomPitch = orbitProxy.pitch;
				st.roomYaw = baseRoomYaw + dragYawOffset;
				st.roomPitch = clamp(baseRoomPitch + dragPitchOffset, 0.1, 1.05);
			},
		},
		0.40,
	)
	// Beat 2: Semantic hazard/safe callouts locked
	.to(beat3b, { opacity: 1, y: 0, duration: 0.12, ease: "power2.out" }, 0.54)
	.to({}, { duration: 0.24 }, 0.76);

// Fade room subtly when entering closing endplate
ScrollTrigger.create({
	trigger: "#act-end",
	start: "top 82%",
	end: "top 25%",
	scrub: true,
	onUpdate: (self) => {
		if (self.progress > 0.02) {
			semanticLegend.classList.remove("is-visible");
			reticleLayer.classList.remove("is-visible");
		}
		st.roomEndFade = 1.0 - self.progress * 0.72;
	},
});

// Measured M1 benchmark counters on closing endplate
document.querySelectorAll("[data-count]").forEach((el) => {
	const target = Number(el.dataset.count);
	const dec = Number(el.dataset.decimals || 0);
	const small = el.querySelector("small");
	const suffixHtml = small ? small.outerHTML : "";
	const obj = { v: 0 };
	ScrollTrigger.create({
		trigger: "#act-end",
		start: "top 75%",
		once: true,
		onEnter: () => {
			gsap.to(obj, {
				v: target,
				duration: prefersReduced ? 0.01 : 1.25,
				ease: "power3.out",
				onUpdate: () => {
					const loc = isZh ? "zh-CN" : "en-US";
					const formatted =
						dec > 0 ? obj.v.toFixed(dec) : Math.round(obj.v).toLocaleString(loc);
					el.innerHTML = formatted + suffixHtml;
				},
			});
		},
	});
});

/* ----------------------------------------------------------
 * 5. Optional Settled-Room Drag Orbit (never captures wheel!)
 * ---------------------------------------------------------- */
let isDragging = false;
let lastX = 0;
let lastY = 0;

roomDragSurface.addEventListener("pointerdown", (e) => {
	if (e.pointerType === "mouse") e.preventDefault();
	isDragging = true;
	lastX = e.clientX;
	lastY = e.clientY;
	document.body.classList.add("is-orbiting");
	roomDragSurface.setPointerCapture(e.pointerId);
});

roomDragSurface.addEventListener("pointermove", (e) => {
	if (!isDragging) return;
	const dx = e.clientX - lastX;
	const dy = e.clientY - lastY;
	lastX = e.clientX;
	lastY = e.clientY;
	dragYawOffset = clamp(dragYawOffset - dx * 0.007, -0.85, 0.85);
	dragPitchOffset = clamp(dragPitchOffset + dy * 0.005, -0.22, 0.45);
	st.roomYaw = baseRoomYaw + dragYawOffset;
	st.roomPitch = clamp(baseRoomPitch + dragPitchOffset, 0.1, 1.05);
});

const stopDrag = () => {
	isDragging = false;
	document.body.classList.remove("is-orbiting");
};
roomDragSurface.addEventListener("pointerup", stopDrag);
roomDragSurface.addEventListener("pointercancel", stopDrag);

/* ----------------------------------------------------------
 * 6. Chapter Rail Navigation & Replay
 * ---------------------------------------------------------- */
const CHAPTER_SPECS = [
	{ selector: "#act-plane", trigger: null, progress: 0 },
	{ selector: "#act-field", trigger: () => tl2.scrollTrigger, progress: 0.64 },
	{ selector: "#act-room", trigger: () => tl3.scrollTrigger, progress: 0.82 },
];
railButtons.forEach((btn, idx) => {
	btn.addEventListener("click", () => {
		const spec = CHAPTER_SPECS[idx];
		if (!spec) return;
		let y = 0;
		if (idx > 0) {
			const s = spec.trigger ? spec.trigger() : null;
			if (s && Number.isFinite(s.start) && Number.isFinite(s.end)) {
				y = s.start + (s.end - s.start) * spec.progress;
			} else {
				const target = document.querySelector(spec.selector);
				if (!target) return;
				y = target.getBoundingClientRect().top + window.scrollY;
			}
		}
		if (lenis) {
			lenis.scrollTo(y, { duration: 1.05 });
		} else {
			window.scrollTo({ top: y, behavior: prefersReduced ? "auto" : "smooth" });
		}
	});
});

let revealTl = null;

function revealSite() {
	if (revealTl) {
		revealTl.kill();
		revealTl = null;
	}
	engine.setPaused(false);
	engine.renderOnce();

	if (prefersReduced) {
		preloader.root.style.display = "none";
		document.documentElement.classList.remove("is-loading");
		if (lenis) lenis.start();
		requestAnimationFrame(() => ScrollTrigger.refresh());
		return;
	}

	revealTl = gsap.timeline({
		onComplete: () => {
			preloader.root.style.display = "none";
			document.documentElement.classList.remove("is-loading");
			revealTl = null;
			if (lenis) lenis.start();
			requestAnimationFrame(() => ScrollTrigger.refresh());
		},
	});

	revealTl
		.fromTo(preloader.meta, { opacity: 1, y: 0 }, { opacity: 0, y: -12, duration: 0.28, ease: "power2.in" }, 0)
		.fromTo(preloader.svgWrap, { scale: 1, opacity: 1 }, { scale: 3.4, opacity: 0, duration: 0.88, ease: "expo.inOut" }, 0.06)
		.fromTo(preloader.root, { opacity: 1 }, { opacity: 0, duration: 0.52, ease: "power2.out" }, 0.4)
		.to(heroLines, { yPercent: 0, opacity: 1, duration: 0.88, stagger: 0.08, ease: "expo.out" }, 0.48)
		.to(heroFades, { opacity: 1, y: 0, duration: 0.68, stagger: 0.06, ease: "power3.out" }, 0.64);
}

function replayIntro() {
	if (revealTl) {
		revealTl.kill();
		revealTl = null;
	}
	gsap.killTweensOf([preloader.root, preloader.svgWrap, preloader.meta, ".hero-copy", ".hero-foot", heroLines, heroFades]);
	gsap.set(preloader.root, { opacity: 1 });
	gsap.set(preloader.svgWrap, { scale: 1, opacity: 1 });
	gsap.set(preloader.meta, { opacity: 1, y: 0 });

	dragYawOffset = 0;
	dragPitchOffset = 0;
	setFocusItem(0);
	if (lenis) {
		lenis.stop();
		lenis.scrollTo(0, { immediate: true, force: true });
	}
	window.scrollTo({ top: 0, left: 0, behavior: "instant" });

	tl1.progress(0);
	bridge12.progress(0);
	tl2.progress(0);
	bridge23.progress(0);
	tl3.progress(0);
	gsap.set([".hero-copy", ".hero-foot"], { opacity: 1, y: 0 });

	Object.assign(st, {
		planeOpacity: 1.0,
		planeKeepRatio: 1.0,
		planeSizeMul: 1.0,
		planeSphereMode: 0.0,
		planeDepthSpread: 0.0,
		planeGapOpen: 0.0,
		planeGapExtra: 0.0,
		planeCamZ: 7.4,
		fieldFadeIn: 0.0,
		fieldFadeBoost: 0.0,
		fieldFadeOut: 1.0,
		fieldPrecision: 0.0,
		fieldMorph: 0.0,
		fieldSphereMix: 1.0,
		roomFadeIn: 0.0,
		roomEndFade: 1.0,
		roomConvergeIntro: 0.0,
		roomConvergeMain: 0.0,
		roomScanPos: -2.6,
		roomScanActive: 0.0,
		camBlendAB: 0.0,
		camBlendBC: 0.0,
	});
	beat2aGate.in = 0;
	beat2aGate.out = 1;
	renderBeat2a();
	beat3aGate.in = 0;
	beat3aGate.out = 1;
	renderBeat3a();
	if (!prefersReduced) {
		gsap.set(heroLines, { yPercent: 108, opacity: 0 });
		gsap.set(heroFades, { opacity: 0, y: 14 });
	}
	setActiveChapter(0);
	engine.updateCameraAndUniforms();
	engine.renderOnce();
	engine.setPaused(true);
	preloader.run({ minHoldMs: 1550, alreadyReady: true, onReveal: revealSite });
}

document.querySelectorAll("[data-replay]").forEach((btn) => {
	btn.addEventListener("click", replayIntro);
});

/* ----------------------------------------------------------
 * 7. Desktop Optical Viewfinder Cursor
 * ---------------------------------------------------------- */
const cursorDot = document.getElementById("cursorDot");
const cursorFrame = document.getElementById("cursorFrame");
if (
	cursorDot &&
	cursorFrame &&
	window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
	!prefersReduced
) {
	let mx = window.innerWidth * 0.5;
	let my = window.innerHeight * 0.5;
	let fx = mx;
	let fy = my;

	window.addEventListener(
		"pointermove",
		(e) => {
			mx = e.clientX;
			my = e.clientY;
			engine.setPointerNdc((mx / window.innerWidth) * 2 - 1, -(my / window.innerHeight) * 2 + 1);
			cursorDot.style.opacity = "1";
			cursorFrame.style.opacity = "1";
			cursorDot.style.transform = `translate3d(${mx}px, ${my}px, 0)`;
		},
		{ passive: true },
	);

	const cursorLoop = () => {
		fx += (mx - fx) * 0.16;
		fy += (my - fy) * 0.16;
		cursorFrame.style.transform = `translate3d(${fx.toFixed(1)}px, ${fy.toFixed(1)}px, 0)`;
		requestAnimationFrame(cursorLoop);
	};
	requestAnimationFrame(cursorLoop);

	const hideCursor = () => {
		cursorDot.style.opacity = "0";
		cursorFrame.style.opacity = "0";
	};
	document.addEventListener("pointerleave", hideCursor);
	window.addEventListener("blur", hideCursor);

	document.addEventListener("pointerover", (e) => {
		if (e.target.closest("a, button")) cursorFrame.classList.add("is-hover");
	});
	document.addEventListener("pointerout", (e) => {
		if (e.target.closest("a, button")) cursorFrame.classList.remove("is-hover");
	});
}

/* ----------------------------------------------------------
 * 8. Start Engine Loop & Guaranteed >= 2.0s Preloader
 * ---------------------------------------------------------- */
engine.onFrame = projectReticles;
engine.start();
preloader.setProgress(88);

// Preloader waits ONLY for core fonts/scripts (~390 KB) so Act I opens right at 2.0s!
// Meanwhile, 3DGS LOD0 + compact HD scenes stream sequentially in the background.
const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
fontsReady.then(() => {
	preloader.markReady();
});

refreshFieldChip();
refreshRoomChip();
engine.loadAssets({
	onMeta: (items) => buildSemanticUi(items),
	onFieldState: refreshFieldChip,
	onRoomState: refreshRoomChip,
});

preloader.run({ minHoldMs: 2000, onReveal: revealSite });
