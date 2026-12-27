/**
 * Exact port of SplatSafe loader-long.html AF bellows hunting preloader.
 * Guarantees at least minHoldMs (default 2000ms) display time before locking.
 */

const ICON = {
	bracketStroke: [203, 207, 214], // #cbcfd6
	big: { cx: 522.3, cy: 479.7, rx: 213, ry: 136, angle: 45 },
	small: { cx: 427.8, cy: 574.5, rx: 129.5, ry: 83, angle: 45 },
};

const CFG = {
	huntPeriodMs: 1550,
	minCycles: 1,
	maxBlur: 30,
	minBlur: 4.5,
	breathScale: 1.08,
	drift: 8,
	bracketDuration: 500,
	initSpread: 72,
	contractDepth: 28,
	bounce: 0.62,
	safetyTimeoutMs: 5000,
};

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const smoothstep = (e0, e1, x) => {
	const t = clamp((x - e0) / (e1 - e0), 0, 1);
	return t * t * (3 - 2 * t);
};
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

function setEllipse(el, cx, cy, rx, ry, angle) {
	el.setAttribute("cx", cx.toFixed(2));
	el.setAttribute("cy", cy.toFixed(2));
	el.setAttribute("rx", rx.toFixed(2));
	el.setAttribute("ry", ry.toFixed(2));
	el.setAttribute("transform", `rotate(${angle} ${cx.toFixed(2)} ${cy.toFixed(2)})`);
}

export function createPreloader({ isZh = false, prefersReduced = false } = {}) {
	const LABELS = isZh
		? {
				hunting: "AF · 自动对焦",
				returning: "AF · 回拉聚焦",
				locking: "AF · 框体锁定",
				locked: "AF · 已锁定",
			}
		: {
				hunting: "AF · HUNTING",
				returning: "AF · RETURNING",
				locking: "AF · LOCKING",
				locked: "AF · LOCKED",
			};

	const root = document.getElementById("preloader");
	const svgWrap = document.getElementById("preSvgWrap");
	const splats = document.getElementById("preSplats");
	const blurNode = document.getElementById("preBlurNode");
	const bigEl = document.getElementById("preBig");
	const clipBigEl = document.getElementById("preClipBig");
	const smallEl = document.getElementById("preSmall");
	const overlapEl = document.getElementById("preOverlap");
	const brackets = document.getElementById("preBrackets");
	const tl = document.getElementById("preTL");
	const tr = document.getElementById("preTR");
	const bl = document.getElementById("preBL");
	const br = document.getElementById("preBR");
	const meta = document.getElementById("preMeta");
	const statusEl = document.getElementById("preStatus");
	const pctEl = document.getElementById("prePct");
	const barFill = document.getElementById("preBarFill");

	let mode = "loading";
	let rafId = 0;
	let safetyTimer = 0;
	let loadStart = 0;
	let lockStart = 0;
	let targetCycle = 1;
	let settleEndMs = 0;
	let targetPct = 14;
	let displayPct = 4;
	let readyFlag = false;
	let activeResolve = null;

	function applySplatsPose(pose) {
		if (pose.blur <= 0.05) {
			splats.removeAttribute("filter");
		} else {
			blurNode.setAttribute("stdDeviation", pose.blur.toFixed(2));
			splats.setAttribute("filter", "url(#pre-blur)");
		}
		splats.setAttribute("opacity", pose.opacity.toFixed(3));
		if (Math.abs(pose.scale - 1) < 0.0005) {
			splats.removeAttribute("transform");
		} else {
			splats.setAttribute(
				"transform",
				`translate(500 500) scale(${pose.scale.toFixed(4)}) translate(-500 -500)`,
			);
		}
		setEllipse(bigEl, pose.bigX, pose.bigY, ICON.big.rx, ICON.big.ry, ICON.big.angle);
		setEllipse(clipBigEl, pose.bigX, pose.bigY, ICON.big.rx, ICON.big.ry, ICON.big.angle);
		setEllipse(smallEl, pose.smallX, pose.smallY, ICON.small.rx, ICON.small.ry, ICON.small.angle);
		setEllipse(overlapEl, pose.smallX, pose.smallY, ICON.small.rx, ICON.small.ry, ICON.small.angle);
	}

	function applyBrackets(opacity, d, strokeColor) {
		brackets.setAttribute("opacity", opacity.toFixed(3));
		tl.setAttribute("transform", `translate(${(-d).toFixed(2)} ${(-d).toFixed(2)})`);
		tr.setAttribute("transform", `translate(${d.toFixed(2)} ${(-d).toFixed(2)})`);
		bl.setAttribute("transform", `translate(${(-d).toFixed(2)} ${d.toFixed(2)})`);
		br.setAttribute("transform", `translate(${d.toFixed(2)} ${d.toFixed(2)})`);
		brackets.setAttribute("stroke", strokeColor);
	}

	function evalHuntPose(elapsedMs) {
		const period = CFG.huntPeriodMs;
		const cycleIdx = Math.floor(elapsedMs / period);
		const f = (elapsedMs % period) / period;
		const fw = f + 0.06 * Math.sin(2 * Math.PI * f);
		const cycleDepth = 0.84 + 0.16 * Math.sin(cycleIdx * 2.1 + 0.6);
		const clearAmount = Math.pow(0.5 * (1 - Math.cos(2 * Math.PI * fw)), 1.15) * cycleDepth;
		const s = clamp(1 - clearAmount, 0, 1);

		const blur = CFG.minBlur + (CFG.maxBlur - CFG.minBlur) * s;
		const scale = 1 + (CFG.breathScale - 1) * s;
		const opacity = 0.96 - 0.18 * s;
		const off = CFG.drift * (0.25 + 0.75 * s);
		const sway = CFG.drift * 0.22 * Math.sin(2 * Math.PI * f) * (1 - s);

		return {
			blur,
			scale,
			opacity,
			bigX: ICON.big.cx + off + sway,
			bigY: ICON.big.cy - off + sway * 0.5,
			smallX: ICON.small.cx - off - sway * 0.6,
			smallY: ICON.small.cy + off - sway * 0.4,
		};
	}

	function getCrestPose() {
		return {
			blur: CFG.maxBlur,
			scale: CFG.breathScale,
			opacity: 0.78,
			bigX: ICON.big.cx + CFG.drift,
			bigY: ICON.big.cy - CFG.drift,
			smallX: ICON.small.cx - CFG.drift,
			smallY: ICON.small.cy + CFG.drift,
		};
	}

	function setProgress(pct) {
		targetPct = Math.max(targetPct, clamp(pct, 0, 100));
	}

	function markReady() {
		readyFlag = true;
		setProgress(100);
	}

	function initiateComplete(now = performance.now()) {
		if (mode !== "loading") return;
		const period = CFG.huntPeriodMs;
		const elapsed = Math.max(0, now - loadStart);
		const curCycle = Math.floor(elapsed / period);
		const f = (elapsed % period) / period;

		statusEl.textContent = LABELS.returning;
		meta.className = "pre-meta is-settling";

		if ((f < 0.14 || f > 0.88) && curCycle >= CFG.minCycles) {
			mode = "locking";
			lockStart = now;
		} else if (isAlreadyReady && elapsed >= currentMinHoldMs) {
			mode = "locking";
			lockStart = now;
		} else {
			targetCycle = Math.max(CFG.minCycles, curCycle + 1);
			settleEndMs = targetCycle * period;
			mode = "settling";
		}
	}

	let isAlreadyReady = false;
	let currentMinHoldMs = 2000;

	function stop() {
		if (rafId) {
			cancelAnimationFrame(rafId);
			rafId = 0;
		}
		if (safetyTimer) {
			clearTimeout(safetyTimer);
			safetyTimer = 0;
		}
	}

	function run({ minHoldMs = 2000, alreadyReady = false, onReveal } = {}) {
		stop();
		isAlreadyReady = Boolean(alreadyReady);
		currentMinHoldMs = minHoldMs;
		readyFlag = isAlreadyReady;
		document.documentElement.classList.add("is-loading");
		root.style.display = "grid";
		root.style.opacity = "1";
		root.style.pointerEvents = "auto";
		svgWrap.style.transform = "scale(1)";
		svgWrap.style.opacity = "1";
		meta.style.transform = "translateY(0)";
		meta.style.opacity = "1";
		meta.className = "pre-meta";
		statusEl.textContent = LABELS.hunting;
		displayPct = 4;
		targetPct = isAlreadyReady ? 18 : Math.max(targetPct, 18);
		pctEl.textContent = "04%";
		barFill.style.inlineSize = "4%";
		applySplatsPose(evalHuntPose(0));
		applyBrackets(0, CFG.initSpread, "#cbcfd6");

		if (prefersReduced) {
			applySplatsPose({
				blur: 0,
				scale: 1,
				opacity: 1,
				bigX: ICON.big.cx,
				bigY: ICON.big.cy,
				smallX: ICON.small.cx,
				smallY: ICON.small.cy,
			});
			applyBrackets(1, 0, "#cbcfd6");
			pctEl.textContent = "100%";
			barFill.style.inlineSize = "100%";
			statusEl.textContent = LABELS.locked;
			meta.className = "pre-meta is-locked";
			return new Promise((resolve) => {
				safetyTimer = setTimeout(() => {
					if (onReveal) onReveal();
					resolve();
				}, 450);
			});
		}

		mode = "loading";
		loadStart = performance.now();
		const holdUntil = loadStart + minHoldMs;

		return new Promise((resolve) => {
			activeResolve = resolve;

			// Safety timeout guarantees the preloader can never stall forever
			safetyTimer = setTimeout(() => {
				readyFlag = true;
				setProgress(100);
				if (mode === "loading") initiateComplete(performance.now());
			}, CFG.safetyTimeoutMs);

			const tick = () => {
				const now = performance.now();
				const elapsed = Math.max(0, now - loadStart);
				// Smooth progress tied both to elapsed minHoldMs and real asset readiness
				const timeRatio = clamp(elapsed / minHoldMs, 0, 1);
				const effectiveGoal =
					mode === "locked"
						? 100
						: isAlreadyReady
							? Math.min(mode === "loading" ? 94 : 99, 4 + timeRatio * 90)
							: Math.min(mode === "loading" ? 94 : 99, Math.max(timeRatio * 88, targetPct * 0.96));
				displayPct += (effectiveGoal - displayPct) * (isAlreadyReady ? 0.14 : 0.095);
				const pInt = Math.round(clamp(displayPct, 0, 100));
				pctEl.textContent = `${String(pInt).padStart(2, "0")}%`;
				barFill.style.inlineSize = `${displayPct.toFixed(1)}%`;

				if (mode === "loading" && readyFlag && now >= holdUntil) {
					initiateComplete(now);
				}

				if (mode === "loading" || mode === "settling") {
					if (mode === "settling" && elapsed >= settleEndMs) {
						applySplatsPose(getCrestPose());
						mode = "locking";
						lockStart = now;
						statusEl.textContent = LABELS.locking;
						meta.className = "pre-meta is-settling";
					} else {
						applySplatsPose(evalHuntPose(elapsed));
						applyBrackets(0, CFG.initSpread, "#cbcfd6");
						rafId = requestAnimationFrame(tick);
						return;
					}
				}

				if (mode === "locking") {
					const lockElapsed = Math.max(0, now - lockStart);
					const finalPullMs = CFG.huntPeriodMs * 0.44;
					const bracketStartMs = Math.max(0, finalPullMs - CFG.bracketDuration * 0.46);
					const lockTotalMs = Math.max(finalPullMs, bracketStartMs + CFG.bracketDuration);

					const crest = getCrestPose();
					const pBlur = clamp(lockElapsed / finalPullMs, 0, 1);
					const c = 0.5 * (1 + Math.cos(Math.PI * pBlur));
					const blur = crest.blur * c <= 0.05 ? 0 : crest.blur * c;

					applySplatsPose({
						blur,
						scale: 1 + (crest.scale - 1) * c,
						opacity: 1 - (1 - crest.opacity) * c,
						bigX: ICON.big.cx + (crest.bigX - ICON.big.cx) * c,
						bigY: ICON.big.cy + (crest.bigY - ICON.big.cy) * c,
						smallX: ICON.small.cx + (crest.smallX - ICON.small.cx) * c,
						smallY: ICON.small.cy + (crest.smallY - ICON.small.cy) * c,
					});

					let bOpacity = 0;
					let d = CFG.initSpread;
					let strokeColor = "#cbcfd6";

					if (lockElapsed > bracketStartMs) {
						const bu = clamp((lockElapsed - bracketStartMs) / CFG.bracketDuration, 0, 1);
						bOpacity = smoothstep(0, 0.14, bu);
						if (bu <= 0.36) {
							d = CFG.initSpread + (-CFG.contractDepth - CFG.initSpread) * easeOutCubic(bu / 0.36);
						} else {
							const p = (bu - 0.36) / 0.64;
							const damping = 6.9 - CFG.bounce * 5.0;
							const taper = 1 - smoothstep(0.86, 1.0, p);
							d = -CFG.contractDepth * Math.exp(-damping * p) * Math.cos(Math.PI * 2.2 * p) * taper;
						}

						if (bu >= 0.34 && bu <= 0.56) {
							const mix = Math.sin((Math.PI * (bu - 0.34)) / 0.22) * 0.65;
							const r = Math.round(ICON.bracketStroke[0] + (255 - ICON.bracketStroke[0]) * mix);
							const g = Math.round(ICON.bracketStroke[1] + (255 - ICON.bracketStroke[1]) * mix);
							const b = Math.round(ICON.bracketStroke[2] + (255 - ICON.bracketStroke[2]) * mix);
							strokeColor = `rgb(${r},${g},${b})`;
						}
					}
					applyBrackets(bOpacity, d, strokeColor);

					if (lockElapsed >= lockTotalMs) {
						mode = "locked";
						clearTimeout(safetyTimer);
						safetyTimer = 0;
						applySplatsPose({
							blur: 0,
							scale: 1,
							opacity: 1,
							bigX: ICON.big.cx,
							bigY: ICON.big.cy,
							smallX: ICON.small.cx,
							smallY: ICON.small.cy,
						});
						applyBrackets(1, 0, "#cbcfd6");
						pctEl.textContent = "100%";
						barFill.style.inlineSize = "100%";
						statusEl.textContent = LABELS.locked;
						meta.className = "pre-meta is-locked";
						rafId = 0;
						if (onReveal) onReveal();
						if (activeResolve) {
							const fn = activeResolve;
							activeResolve = null;
							fn();
						}
					} else {
						rafId = requestAnimationFrame(tick);
					}
				}
			};

			rafId = requestAnimationFrame(tick);
		});
	}

	return {
		root,
		svgWrap,
		meta,
		run,
		setProgress,
		markReady,
		stop,
	};
}
