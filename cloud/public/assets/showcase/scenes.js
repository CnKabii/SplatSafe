/**
 * Seeded procedural 3D Gaussian Splatting datasets for all 3 exhibition acts:
 *  - Layer A (planeData): 10,000 splats forming a flat 3DGS exhibition plane
 *    with exact SplatSafe dual-ellipse + viewfinder bracket geometry, pre-sorted
 *    so instanceCount dynamically sparsifies down to ~550 balanced 3D spheres.
 *  - Layer B (fieldData): 18,000 splats pre-sorted by precision tier (0..1),
 *    morphing from a multi-scale sphere background into a crisp Architectural
 *    Corner Study 3DGS diorama with true 3D tangent-plane axes (aAxisU/aAxisV).
 *  - Layer C (roomData): 22,000 fresh anisotropic Gaussian ellipsoids flying
 *    in from afar to form a detailed dormitory cutaway room with 5 distinct
 *    semantic objects (HAZARD vs SAFE vs NOMINAL) revealed by a volumetric scan.
 */

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function makeRng(seed) {
	let s = seed >>> 0;
	const rand = () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 4294967296;
	};
	const range = (a, b) => a + (b - a) * rand();
	return { rand, range };
}

function hexToRgb(hex) {
	return [
		((hex >> 16) & 255) / 255,
		((hex >> 8) & 255) / 255,
		(hex & 255) / 255,
	];
}

function mixRgb(a, b, t) {
	const k = clamp(t, 0, 1);
	return [
		a[0] + (b[0] - a[0]) * k,
		a[1] + (b[1] - a[1]) * k,
		a[2] + (b[2] - a[2]) * k,
	];
}

function normalize3(x, y, z) {
	const len = Math.hypot(x, y, z) || 1;
	return [x / len, y / len, z / len];
}

/** Build orthonormal tangent basis (u, v) on a surface with given normal and half-axes */
function makeTangentAxes(nx, ny, nz, su, sv, angle) {
	const n = normalize3(nx, ny, nz);
	const ref = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
	// u0 = normalize(cross(ref, n))
	let ux = ref[1] * n[2] - ref[2] * n[1];
	let uy = ref[2] * n[0] - ref[0] * n[2];
	let uz = ref[0] * n[1] - ref[1] * n[0];
	const u0 = normalize3(ux, uy, uz);
	// v0 = cross(n, u0)
	const v0 = [
		n[1] * u0[2] - n[2] * u0[1],
		n[2] * u0[0] - n[0] * u0[2],
		n[0] * u0[1] - n[1] * u0[0],
	];
	const c = Math.cos(angle);
	const s = Math.sin(angle);
	return {
		u: [
			(u0[0] * c + v0[0] * s) * su,
			(u0[1] * c + v0[1] * s) * su,
			(u0[2] * c + v0[2] * s) * su,
		],
		v: [
			(-u0[0] * s + v0[0] * c) * sv,
			(-u0[1] * s + v0[1] * c) * sv,
			(-u0[2] * s + v0[2] * c) * sv,
		],
	};
}

/** Point-in-rotated-ellipse test */
function inRotEllipse(px, py, cx, cy, rx, ry, angleRad) {
	const dx = px - cx;
	const dy = py - cy;
	const c = Math.cos(-angleRad);
	const s = Math.sin(-angleRad);
	const lx = dx * c - dy * s;
	const ly = dx * s + dy * c;
	return (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1.0;
}

/**
 * Even jittered grid over [minA, maxA] x [minB, maxB] that supplies each cell's
 * distance to the nearest rectangle boundary so splat radii taper cleanly at
 * edges — eliminating scalloped/lacy borders ("花边").
 */
function stratifiedRect(nx, ny, minA, maxA, minB, maxB, jitterFrac, rand, cb) {
	const spanA = maxA - minA;
	const spanB = maxB - minB;
	const stepA = spanA / nx;
	const stepB = spanB / ny;
	const padA = stepA * 0.5;
	const padB = stepB * 0.5;
	for (let iy = 0; iy < ny; iy++) {
		for (let ix = 0; ix < nx; ix++) {
			const ja = (rand() - 0.5) * jitterFrac * stepA;
			const jb = (rand() - 0.5) * jitterFrac * stepB;
			const a = clamp(minA + (ix + 0.5) * stepA + ja, minA + padA * 0.55, maxA - padA * 0.55);
			const b = clamp(minB + (iy + 0.5) * stepB + jb, minB + padB * 0.55, maxB - padB * 0.55);
			const edgeA = Math.min(a - minA, maxA - a);
			const edgeB = Math.min(b - minB, maxB - b);
			cb(a, b, edgeA, edgeB, stepA, stepB);
		}
	}
}

/* =========================================================================
 * LAYER A: Flat 3DGS Exhibition Plane (10,000 splats, pre-sorted by rank)
 * ========================================================================= */
export function buildPlaneData() {
	const { rand, range } = makeRng(20260401);
	const TOTAL = 10000;
	const HERO_SPARSE = 550;

	const records = [];
	const deg45 = Math.PI / 4;
	const ICON_NORM_SIZE = 1.55;

	const FIRE = hexToRgb(0xff561f);
	const TANGERINE = hexToRgb(0xfe8737);
	const AMBER = hexToRgb(0xfeab3e);
	const SILVER = hexToRgb(0xcbd0d8);
	const SLATE_BLUE = hexToRgb(0x283044);
	const SLATE_MID = hexToRgb(0x3a435a);
	const OBSIDIAN_HI = hexToRgb(0x1b202e);

	// 1) Stratified 550 low-rank splats across the entire plane (guaranteed balanced sparse spheres)
	const golden = Math.PI * (3 - Math.sqrt(5));
	for (let i = 0; i < HERO_SPARSE; i++) {
		const f = (i + 0.5) / HERO_SPARSE;
		const rNorm = Math.sqrt(f);
		const theta = i * golden;
		const px = clamp(rNorm * Math.cos(theta) * 5.8 + range(-0.22, 0.22), -5.6, 5.6);
		const py = clamp(rNorm * Math.sin(theta) * 3.4 + range(-0.18, 0.18), -3.2, 3.2);

		const pick = rand();
		const col = pick < 0.24 ? FIRE : pick < 0.42 ? TANGERINE : pick < 0.56 ? AMBER : pick < 0.72 ? SILVER : pick < 0.88 ? SLATE_MID : SLATE_BLUE;
		const alpha = pick < 0.72 ? range(0.45, 0.82) : range(0.32, 0.6);
		const sx = range(0.05, 0.095);
		const sy = sx * range(0.72, 1.0);
		const rot = range(0, Math.PI);

		const dirLen = Math.hypot(px, py) || 0.001;
		const depthOffset = i < 140 ? range(1.6, 4.4) : i < 360 ? range(-0.4, 2.2) : range(-2.6, 0.4);

		records.push({
			x: px,
			y: py,
			z: 0,
			sx,
			sy,
			rot,
			col,
			alpha,
			rank: i / TOTAL,
			depthOffset,
			rdx: px / dirLen,
			rdy: py / dirLen,
			isIcon: 0.0,
		});
	}

	// Helper to push non-hero plane splats (indices 550..9999)
	const pushDetail = (x, y, sx, sy, rot, col, alpha, isIcon = 0.0) => {
		const dirLen = Math.hypot(x, y) || 0.001;
		records.push({
			x,
			y,
			z: 0,
			sx,
			sy,
			rot,
			col,
			alpha,
			rank: 0.055 + rand() * 0.945,
			depthOffset: range(-2.5, 4.1),
			rdx: x / dirLen,
			rdy: y / dirLen,
			isIcon,
		});
	};

	// Normalized local icon coordinates: bracket half-extent (300 SVG units) == 1.0 local unit
	const toIcon = (svgX, svgY) => [
		(svgX - 500) / 300,
		(500 - svgY) / 300,
	];

	// 2) Exact Big Ellipse (#ff561f) filled with crisp flat Gaussian ellipsoids (2,900)
	for (let i = 0; i < 2900; i++) {
		const r = Math.sqrt(rand());
		const th = rand() * Math.PI * 2;
		const ex = r * Math.cos(th) * 213;
		const ey = r * Math.sin(th) * 136;
		const sx = 522.3 + ex * Math.cos(deg45) - ey * Math.sin(deg45);
		const sy = 479.7 + ex * Math.sin(deg45) + ey * Math.cos(deg45);
		if (inRotEllipse(sx, sy, 427.8, 574.5, 129.5, 83, deg45)) continue;
		const [px, py] = toIcon(sx, sy);
		const edgeSoft = r > 0.9 ? 0.68 : 0.92;
		const tint = mixRgb(FIRE, [1.0, 0.42, 0.2], rand() * 0.14);
		pushDetail(px, py, range(0.056, 0.092) / ICON_NORM_SIZE, range(0.036, 0.06) / ICON_NORM_SIZE, -deg45 + range(-0.15, 0.15), tint, edgeSoft, 1.0);
	}

	// 3) Exact Small Ellipse (#fe8737) & Intersection (#feab3e) (2,100)
	for (let i = 0; i < 2100; i++) {
		const r = Math.sqrt(rand());
		const th = rand() * Math.PI * 2;
		const ex = r * Math.cos(th) * 129.5;
		const ey = r * Math.sin(th) * 83;
		const sx = 427.8 + ex * Math.cos(deg45) - ey * Math.sin(deg45);
		const sy = 574.5 + ex * Math.sin(deg45) + ey * Math.cos(deg45);
		const isOverlap = inRotEllipse(sx, sy, 522.3, 479.7, 213, 136, deg45);
		const [px, py] = toIcon(sx, sy);
		const col = isOverlap ? mixRgb(AMBER, [1.0, 0.78, 0.35], rand() * 0.18) : mixRgb(TANGERINE, AMBER, rand() * 0.12);
		pushDetail(px, py, range(0.048, 0.082) / ICON_NORM_SIZE, range(0.032, 0.054) / ICON_NORM_SIZE, -deg45 + range(-0.12, 0.12), col, isOverlap ? 0.98 : 0.92, 1.0);
	}

	// 4) Exact Viewfinder Corner Brackets (#cbcfd6) — 4 crisp L-brackets (1,050)
	const bracketSegs = [
		[200.75, 324.5, 200.75, 200.75],
		[200.75, 200.75, 324.5, 200.75],
		[675.5, 200.75, 799.25, 200.75],
		[799.25, 200.75, 799.25, 324.5],
		[200.75, 675.5, 200.75, 799.25],
		[200.75, 799.25, 324.5, 799.25],
		[675.5, 799.25, 799.25, 799.25],
		[799.25, 799.25, 799.25, 675.5],
	];
	for (let sIdx = 0; sIdx < bracketSegs.length; sIdx++) {
		const [x0, y0, x1, y1] = bracketSegs[sIdx];
		const isHoriz = Math.abs(x1 - x0) > Math.abs(y1 - y0);
		for (let i = 0; i < 130; i++) {
			const u = i / 129;
			const [px, py] = toIcon(x0 + (x1 - x0) * u, y0 + (y1 - y0) * u);
			pushDetail(
				px + range(-0.0014, 0.0014),
				py + range(-0.0014, 0.0014),
				(isHoriz ? 0.042 : 0.017) / ICON_NORM_SIZE,
				(isHoriz ? 0.017 : 0.042) / ICON_NORM_SIZE,
				0,
				SILVER,
				1.0,
				1.0,
			);
		}
	}

	// 5) Subtle optical calibration crosshair ticks around icon (260)
	for (let i = 0; i < 260; i++) {
		const side = i % 4;
		const t = range(-280, 280);
		let sx = 500;
		let sy = 500;
		if (side === 0) { sx = 500 + t; sy = 152; }
		else if (side === 1) { sx = 500 + t; sy = 848; }
		else if (side === 2) { sx = 152; sy = 500 + t; }
		else { sx = 848; sy = 500 + t; }
		const [px, py] = toIcon(sx, sy);
		const isMajor = Math.abs(t) < 28 || Math.abs(Math.abs(t) - 180) < 22;
		pushDetail(px, py, (isMajor ? 0.028 : 0.018) / ICON_NORM_SIZE, (isMajor ? 0.028 : 0.018) / ICON_NORM_SIZE, 0, isMajor ? SILVER : SLATE_MID, isMajor ? 0.42 : 0.22, 1.0);
	}

	// 6) Architectural flat grid plane spanning the whole viewport (fill remaining up to TOTAL)
	while (records.length < TOTAL) {
		const mode = rand();
		if (mode < 0.46) {
			// Clean coordinate grid lines
			const vertical = rand() < 0.56;
			if (vertical) {
				const gx = (Math.floor(range(-7, 8)) * 0.78);
				const gy = range(-3.2, 3.2);
				pushDetail(gx, gy, 0.018, 0.068, 0, SLATE_MID, range(0.12, 0.28), 0.0);
			} else {
				const gx = range(-5.6, 5.6);
				const gy = (Math.floor(range(-4, 5)) * 0.78);
				pushDetail(gx, gy, 0.068, 0.018, 0, SLATE_MID, range(0.12, 0.28), 0.0);
			}
		} else if (mode < 0.74) {
			// Subtle obsidian surface dots / Gaussian grain
			const gx = range(-5.6, 5.6);
			const gy = range(-3.2, 3.2);
			pushDetail(gx, gy, range(0.055, 0.14), range(0.032, 0.075), range(-0.4, 0.4), OBSIDIAN_HI, range(0.24, 0.48), 0.0);
		} else {
			// Delicate warm/cool halo around the SplatSafe dual-ellipse mark (local icon coords)
			const a = rand() * Math.PI * 2;
			const rr = range(0.75, 1.75);
			const gx = Math.cos(a) * rr * 1.12;
			const gy = Math.sin(a) * rr * 0.86;
			const isWarm = rand() < 0.48;
			pushDetail(
				gx,
				gy,
				range(0.045, 0.11) / ICON_NORM_SIZE,
				range(0.024, 0.055) / ICON_NORM_SIZE,
				a + deg45,
				isWarm ? mixRgb(FIRE, AMBER, rand()) : SLATE_BLUE,
				isWarm ? range(0.12, 0.34) : range(0.18, 0.36),
				1.0,
			);
		}
	}

	// Keep the first HERO_SPARSE untouched, sort tail by rank ascending
	const tail = records.slice(HERO_SPARSE).sort((a, b) => a.rank - b.rank);
	const ordered = records.slice(0, HERO_SPARSE).concat(tail).slice(0, TOTAL);

	const centers = new Float32Array(TOTAL * 3);
	const scales = new Float32Array(TOTAL * 2);
	const rots = new Float32Array(TOTAL);
	const colors = new Float32Array(TOTAL * 3);
	const alphas = new Float32Array(TOTAL);
	const ranks = new Float32Array(TOTAL);
	const depths = new Float32Array(TOTAL);
	const radialDirs = new Float32Array(TOTAL * 2);
	const isIcon = new Float32Array(TOTAL);

	for (let i = 0; i < TOTAL; i++) {
		const r = ordered[i];
		centers[i * 3] = r.x;
		centers[i * 3 + 1] = r.y;
		centers[i * 3 + 2] = r.z;
		scales[i * 2] = r.sx;
		scales[i * 2 + 1] = r.sy;
		rots[i] = r.rot;
		colors[i * 3] = r.col[0];
		colors[i * 3 + 1] = r.col[1];
		colors[i * 3 + 2] = r.col[2];
		alphas[i] = r.alpha;
		ranks[i] = i / TOTAL;
		depths[i] = r.depthOffset;
		radialDirs[i * 2] = r.rdx;
		radialDirs[i * 2 + 1] = r.rdy;
		isIcon[i] = r.isIcon;
	}

	return {
		count: TOTAL,
		centers,
		scales,
		rots,
		colors,
		alphas,
		ranks,
		depths,
		radialDirs,
		isIcon,
	};
}

/* =========================================================================
 * Shared Architectural Box Helper (built on edge-clamped stratifiedRect)
 * ========================================================================= */
function stratifiedBox(minX, maxX, minY, maxY, minZ, maxZ, faces, density, rand, pushFace) {
	const dx = maxX - minX;
	const dy = maxY - minY;
	const dz = maxZ - minZ;
	const cnt = (len) => Math.max(2, Math.round(len * density));
	const overlap = 1.85;

	for (const face of faces) {
		if (face === "top") {
			stratifiedRect(cnt(dx), cnt(dz), minX, maxX, minZ, maxZ, 0.2, rand, (x, z, ex, ez, sx, sz) => {
				pushFace(x, maxY, z, 0, 1, 0, Math.min(sx * overlap, ex * 0.9 + 0.012), Math.min(sz * overlap, ez * 0.9 + 0.012), "top");
			});
		} else if (face === "front") {
			stratifiedRect(cnt(dx), cnt(dy), minX, maxX, minY, maxY, 0.2, rand, (x, y, ex, ey, sx, sy) => {
				pushFace(x, y, maxZ, 0, 0, 1, Math.min(sx * overlap, ex * 0.9 + 0.012), Math.min(sy * overlap, ey * 0.9 + 0.012), "front");
			});
		} else if (face === "back") {
			stratifiedRect(cnt(dx), cnt(dy), minX, maxX, minY, maxY, 0.2, rand, (x, y, ex, ey, sx, sy) => {
				pushFace(x, y, minZ, 0, 0, -1, Math.min(sx * overlap, ex * 0.9 + 0.012), Math.min(sy * overlap, ey * 0.9 + 0.012), "back");
			});
		} else if (face === "left") {
			stratifiedRect(cnt(dz), cnt(dy), minZ, maxZ, minY, maxY, 0.2, rand, (z, y, ez, ey, sz, sy) => {
				pushFace(minX, y, z, -1, 0, 0, Math.min(sz * overlap, ez * 0.9 + 0.012), Math.min(sy * overlap, ey * 0.9 + 0.012), "left");
			});
		} else if (face === "right") {
			stratifiedRect(cnt(dz), cnt(dy), minZ, maxZ, minY, maxY, 0.2, rand, (z, y, ez, ey, sz, sy) => {
				pushFace(maxX, y, z, 1, 0, 0, Math.min(sz * overlap, ez * 0.9 + 0.012), Math.min(sy * overlap, ey * 0.9 + 0.012), "right");
			});
		}
	}
}

function packFieldRecords(records) {
	// Sort strictly ascending by tier so GPU instanceCount ramps precision cleanly
	records.sort((a, b) => a.tier - b.tier);
	const count = records.length;
	const startPos = new Float32Array(count * 3);
	const targetPos = new Float32Array(count * 3);
	const axisU = new Float32Array(count * 3);
	const axisV = new Float32Array(count * 3);
	const startRadius = new Float32Array(count);
	const startColor = new Float32Array(count * 3);
	const targetColor = new Float32Array(count * 3);
	const alphas = new Float32Array(count);
	const tiers = new Float32Array(count);
	const phases = new Float32Array(count);

	for (let i = 0; i < count; i++) {
		const r = records[i];
		startPos[i * 3] = r.sx;
		startPos[i * 3 + 1] = r.sy;
		startPos[i * 3 + 2] = r.sz;
		targetPos[i * 3] = r.tx;
		targetPos[i * 3 + 1] = r.ty;
		targetPos[i * 3 + 2] = r.tz;
		axisU[i * 3] = r.u[0];
		axisU[i * 3 + 1] = r.u[1];
		axisU[i * 3 + 2] = r.u[2];
		axisV[i * 3] = r.v[0];
		axisV[i * 3 + 1] = r.v[1];
		axisV[i * 3 + 2] = r.v[2];
		startRadius[i] = r.sRad;
		startColor[i * 3] = r.sCol[0];
		startColor[i * 3 + 1] = r.sCol[1];
		startColor[i * 3 + 2] = r.sCol[2];
		targetColor[i * 3] = r.tCol[0];
		targetColor[i * 3 + 1] = r.tCol[1];
		targetColor[i * 3 + 2] = r.tCol[2];
		alphas[i] = r.alpha;
		tiers[i] = count > 1 ? i / (count - 1) : 0;
		phases[i] = r.phase;
	}

	return {
		count,
		startPos,
		targetPos,
		axisU,
		axisV,
		startRadius,
		startColor,
		targetColor,
		alphas,
		tiers,
		phases,
	};
}

/** Directional brightness tint for crisp 3D box face separation */
function shadeFace(col, face) {
	if (face === "top") return [Math.min(1, col[0] * 1.16), Math.min(1, col[1] * 1.14), Math.min(1, col[2] * 1.12)];
	if (face === "front" || face === "right") return col;
	return [col[0] * 0.72, col[1] * 0.72, col[2] * 0.76];
}

/* =========================================================================
 * LAYER B: Dual-Pass Sphere Field -> Architectural Corner Study 3DGS Model
 * Returns { shell, interior, totalCount } so walls NEVER occlude furniture!
 * ========================================================================= */
export function buildFieldData(isMobile = false) {
	const { rand, range } = makeRng(20260718);
	const shellRecs = [];
	const interiorRecs = [];

	const ox = isMobile ? 0.0 : 0.65;
	const oy = isMobile ? -0.15 : 0.0;

	const FIRE = hexToRgb(0xff561f);
	const TANGERINE = hexToRgb(0xfe8737);
	const AMBER = hexToRgb(0xfeab3e);
	const LAMP_CORE = hexToRgb(0xffeab8);
	const SILVER = hexToRgb(0xd8dce4);
	const MONITOR_GLOW = hexToRgb(0x7cc8ff);

	const WALL_COOL = hexToRgb(0x4c5261);
	const WALL_WARM = hexToRgb(0xe8b17b);
	const FLOOR_DARK = hexToRgb(0x323643);
	const FLOOR_WARM = hexToRgb(0x9a704c);
	const RUG_A = hexToRgb(0x485266);
	const RUG_B = hexToRgb(0x635850);
	const WOOD_LIGHT = hexToRgb(0xcf8e57);
	const WOOD_MID = hexToRgb(0x9e663a);
	const WOOD_DARK = hexToRgb(0x6b4227);
	const METAL_DARK = hexToRgb(0x282d38);
	const CHAIR_SEAT = hexToRgb(0x424a5c);
	const CHAIR_BACK = hexToRgb(0x505a6f);

	const makeStartSphere = (tier) => {
		const isHeroBg = tier < 0.08;
		const sx = range(isHeroBg ? -8.2 : -9.0, isHeroBg ? 8.2 : 9.0);
		const sy = range(isHeroBg ? -4.8 : -5.4, isHeroBg ? 4.8 : 5.4);
		const sz = range(isHeroBg ? -6.5 : -7.5, isHeroBg ? 4.2 : 4.6);
		const sRad = isHeroBg
			? (rand() < 0.16 ? range(0.42, 0.68) : rand() < 0.55 ? range(0.22, 0.42) : range(0.14, 0.24))
			: range(0.10, 0.28);
		const p = rand();
		const sCol = p < 0.24 ? FIRE : p < 0.44 ? TANGERINE : p < 0.60 ? AMBER : p < 0.78 ? SILVER : hexToRgb(0x3d4b69);
		return { sx, sy, sz, sRad, sCol };
	};

	const pickTier = (fineBias = 0) => {
		const r = rand() + fineBias;
		if (r < 0.08) return range(0.0, 0.075);
		if (r < 0.36) return range(0.08, 0.42);
		return range(0.42, 0.995);
	};

	const pushTo = (arr, tx, ty, tz, nx, ny, nz, su, sv, angle, tCol, alpha, tier) => {
		const { sx, sy, sz, sRad, sCol } = makeStartSphere(tier);
		const { u, v } = makeTangentAxes(nx, ny, nz, su, sv, angle);
		arr.push({
			sx, sy, sz, sRad, sCol,
			tx: tx + ox, ty: ty + oy, tz,
			u, v, tCol, alpha,
			tier,
			phase: rand() * Math.PI * 2,
		});
	};

	const pushShell = (...args) => pushTo(shellRecs, ...args);
	const pushInt = (...args) => pushTo(interiorRecs, ...args);

	/* ---------- SHELL PASS (Floor + Contact Shadows + Rug + Walls + Trim) ---------- */
	stratifiedRect(56, 50, -1.75, 1.75, -1.55, 1.65, 0.2, rand, (x, z, edgeX, edgeZ, stepX, stepZ) => {
		// Skip dark floor strictly inside the rug so floor splats never bleed through it
		if (x > -1.24 && x < 0.68 && z > -0.28 && z < 1.20) return;
		const distLamp = Math.hypot(x - 0.85, z + 0.58);
		const warm = clamp(1 - distLamp / 2.1, 0, 1);
		const plank = Math.sin(z * 11.0) * 0.025 + (rand() - 0.5) * 0.015;
		let col = mixRgb(FLOOR_DARK, FLOOR_WARM, clamp(warm * warm * 0.88 + plank, 0, 1));

		let ao = 1.0;
		if (x > 0.28 && x < 1.68 && z > -1.36 && z < -0.14) ao *= 0.48;
		const chairD = Math.hypot(x - 0.50, z - 0.16);
		if (chairD < 0.42) ao *= 0.58 + 0.42 * (chairD / 0.42);
		const plantD = Math.hypot(x + 1.24, z - 0.56);
		if (plantD < 0.28) ao *= 0.55 + 0.45 * (plantD / 0.28);

		col = [col[0] * ao, col[1] * ao, col[2] * ao];
		const su = Math.min(stepX * 1.68, edgeX * 0.92 + 0.022);
		const sv = Math.min(stepZ * 1.68, edgeZ * 0.92 + 0.022);
		pushShell(x, 0.0, z, 0, 1, 0, su, sv, 0, col, 0.98, pickTier(0));
	});

	stratifiedRect(32, 26, -1.28, 0.72, -0.32, 1.24, 0.16, rand, (x, z, edgeX, edgeZ, stepX, stepZ) => {
		const distLamp = Math.hypot(x - 0.85, z + 0.58);
		const warm = clamp(1 - distLamp / 2.2, 0, 1);
		const weave = Math.sin((x + z) * 16) * 0.03;
		const border = Math.min(edgeX, edgeZ) < 0.075 ? 0.18 : 0.0;
		let col = mixRgb(RUG_A, RUG_B, clamp(warm * 0.65 + weave + border, 0, 1));
		const chairD = Math.hypot(x - 0.50, z - 0.16);
		if (chairD < 0.38) {
			const k = 0.66 + 0.34 * (chairD / 0.38);
			col = [col[0] * k, col[1] * k, col[2] * k];
		}
		const su = Math.min(stepX * 1.85, edgeX * 0.92 + 0.016);
		const sv = Math.min(stepZ * 1.85, edgeZ * 0.92 + 0.016);
		pushShell(x, 0.014, z, 0, 1, 0, su, sv, 0, col, 0.98, pickTier(0.02));
	});

	stratifiedRect(62, 46, -1.75, 1.75, 0.02, 2.38, 0.18, rand, (x, y, edgeX, edgeY, stepX, stepY) => {
		const distLamp = Math.hypot(x - 0.92, y - 1.24);
		const warm = clamp(1 - distLamp / 2.05, 0, 1);
		const cornerAO = clamp(0.76 + 0.24 * (1 - Math.exp(-Math.hypot(x - 1.75, y) * 1.25)), 0.76, 1);
		const tone = clamp(Math.pow(warm, 1.25) * 0.96 + (rand() - 0.5) * 0.018, 0, 1);
		let col = mixRgb(WALL_COOL, WALL_WARM, tone);
		col = [col[0] * cornerAO, col[1] * cornerAO, col[2] * cornerAO];
		const su = Math.min(stepX * 1.48, edgeX * 0.9 + 0.022);
		const sv = Math.min(stepY * 1.48, edgeY * 0.9 + 0.022);
		pushShell(x, y, -1.55, 0, 0, 1, su, sv, 0, col, 0.96, pickTier(0));
	});

	stratifiedRect(56, 46, -1.55, 1.65, 0.02, 2.38, 0.18, rand, (z, y, edgeZ, edgeY, stepZ, stepY) => {
		const distLamp = Math.hypot(z + 0.72, y - 1.20);
		const warm = clamp(1 - distLamp / 1.95, 0, 1);
		const cornerAO = clamp(0.76 + 0.24 * (1 - Math.exp(-Math.hypot(z + 1.55, y) * 1.25)), 0.76, 1);
		const tone = clamp(Math.pow(warm, 1.2) * 0.95 + (rand() - 0.5) * 0.018, 0, 1);
		let col = mixRgb(WALL_COOL, WALL_WARM, tone);
		col = [col[0] * cornerAO, col[1] * cornerAO, col[2] * cornerAO];
		const su = Math.min(stepZ * 1.48, edgeZ * 0.9 + 0.022);
		const sv = Math.min(stepY * 1.48, edgeY * 0.9 + 0.022);
		pushShell(1.75, y, z, -1, 0, 0, su, sv, 0, col, 0.96, pickTier(0.02));
	});

	for (let i = 0; i < 64; i++) {
		const x = -1.72 + (i / 63) * 3.44;
		pushShell(x, 0.048, -1.535, 0, 0, 1, 0.042, 0.028, 0, hexToRgb(0x636a7d), 0.95, pickTier(0.06));
		pushShell(x, 2.38, -1.55, 0, 1, 0, 0.042, 0.018, 0, hexToRgb(0x7c8396), 0.95, pickTier(0.06));
	}
	for (let i = 0; i < 58; i++) {
		const z = -1.52 + (i / 57) * 3.14;
		pushShell(1.735, 0.048, z, -1, 0, 0, 0.042, 0.028, 0, hexToRgb(0x636a7d), 0.95, pickTier(0.06));
		pushShell(1.75, 2.38, z, 0, 1, 0, 0.018, 0.042, 0, hexToRgb(0x7c8396), 0.95, pickTier(0.06));
	}
	for (let i = 0; i < 46; i++) {
		const y = 0.04 + (i / 45) * 2.32;
		pushShell(1.75, y, 1.65, 0, 0, 1, 0.018, 0.036, 0, hexToRgb(0x7c8396), 0.95, pickTier(0.06));
		pushShell(-1.75, y, -1.55, -1, 0, 0, 0.018, 0.036, 0, hexToRgb(0x6e7588), 0.95, pickTier(0.06));
	}

	/* ---------- INTERIOR PASS (ALWAYS rendered AFTER shell so walls never occlude furniture!) ---------- */
	// Under-desk supports go into shellRecs so they render cleanly underneath the bright tabletop
	stratifiedBox(1.22, 1.64, 0.02, 0.74, -1.28, -0.22, ["front", "left"], 16, rand, (x, y, z, nx, ny, nz, su, sv, face) => {
		const isSeam = Math.abs(y - 0.26) < 0.018 || Math.abs(y - 0.50) < 0.018;
		const col = isSeam ? hexToRgb(0x3a2415) : shadeFace(WOOD_DARK, face);
		pushShell(x, y, z, nx, ny, nz, su, sv, 0, col, 0.98, pickTier(0.05));
	});
	for (const pullY of [0.14, 0.38, 0.62]) {
		stratifiedBox(1.37, 1.49, pullY - 0.012, pullY + 0.012, -0.215, -0.20, ["front"], 14, rand, (x, y, z, nx, ny, nz, su, sv) => {
			pushShell(x, y, z, nx, ny, nz, su, sv, 0, SILVER, 0.98, pickTier(0.14));
		});
	}
	stratifiedBox(0.36, 0.41, 0.02, 0.74, -1.26, -1.21, ["front", "left", "right"], 14, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		pushShell(x, y, z, nx, ny, nz, su, sv, 0, shadeFace(WOOD_DARK, f), 0.98, pickTier(0.06));
	});
	stratifiedBox(0.36, 0.41, 0.02, 0.74, -0.28, -0.23, ["front", "left", "right"], 14, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		pushShell(x, y, z, nx, ny, nz, su, sv, 0, shadeFace(WOOD_DARK, f), 0.98, pickTier(0.06));
	});
	// Crisp bright wooden desk tabletop rendered on top in interiorRecs
	stratifiedBox(0.32, 1.66, 0.74, 0.79, -1.32, -0.18, ["top", "front", "left"], 18, rand, (x, y, z, nx, ny, nz, su, sv, face) => {
		const lampGlow = clamp(1 - Math.hypot(x - 1.12, z + 0.80) / 0.88, 0, 1);
		let col = shadeFace(mixRgb(WOOD_MID, WOOD_LIGHT, 0.35 + 0.1 * Math.sin(z * 18)), face);
		if (face === "top") col = mixRgb(col, LAMP_CORE, lampGlow * 0.42);
		pushInt(x, y, z, nx, ny, nz, su, sv, 0, col, 0.98, pickTier(0.04));
	});

	stratifiedBox(0.68, 0.84, 0.795, 0.815, -1.14, -1.00, ["top", "front"], 14, rand, (x, y, z, nx, ny, nz, su, sv) => {
		pushInt(x, y, z, nx, ny, nz, su, sv, 0, METAL_DARK, 0.98, pickTier(0.12));
	});
	stratifiedBox(0.74, 0.78, 0.815, 0.96, -1.10, -1.07, ["front"], 14, rand, (x, y, z, nx, ny, nz, su, sv) => {
		pushInt(x, y, z, nx, ny, nz, su, sv, 0, hexToRgb(0x434957), 0.98, pickTier(0.12));
	});
	stratifiedBox(0.48, 1.04, 0.93, 1.26, -1.07, -1.04, ["front", "top", "left", "right"], 20, rand, (x, y, z, nx, ny, nz, su, sv, face) => {
		const isBezel = face !== "front" || x < 0.51 || x > 1.01 || y < 0.96 || y > 1.23;
		const screenGrad = clamp((y - 0.96) / 0.27, 0, 1);
		const col = isBezel ? METAL_DARK : mixRgb(hexToRgb(0x4f9ee0), MONITOR_GLOW, screenGrad * 0.65);
		pushInt(x, y, z, nx, ny, nz, su, sv, 0, col, 0.98, pickTier(0.08));
	});
	stratifiedBox(0.56, 0.88, 0.795, 0.81, -0.72, -0.46, ["top"], 16, rand, (x, y, z, nx, ny, nz, su, sv) => {
		const isSpine = Math.abs(x - 0.72) < 0.015;
		pushInt(x, y, z, nx, ny, nz, su, sv, 0, isSpine ? hexToRgb(0x6e7588) : SILVER, 0.96, pickTier(0.14));
	});

	for (let i = 0; i < 60; i++) {
		const a = (i / 60) * Math.PI * 2;
		const r = (i % 3 === 0 ? 0.095 : 0.055);
		pushInt(1.26 + Math.cos(a) * r, 0.802, -0.82 + Math.sin(a) * r, 0, 1, 0, 0.026, 0.026, 0, FIRE, 0.98, pickTier(0.12));
	}
	for (let i = 0; i < 36; i++) {
		const t = i / 35;
		const x = 1.26 - Math.sin(t * Math.PI * 0.62) * 0.19;
		const y = 0.80 + t * 0.56;
		pushInt(x, y, -0.82, 0, 0, 1, 0.016, 0.022, 0.25, TANGERINE, 0.98, pickTier(0.12));
	}
	for (let rIdx = 0; rIdx < 4; rIdx++) {
		const t = rIdx / 3;
		const rad = 0.04 + t * 0.11;
		const cnt = 12 + rIdx * 8;
		for (let i = 0; i < cnt; i++) {
			const a = (i / cnt) * Math.PI * 2;
			pushInt(1.07 + Math.cos(a) * rad, 1.38 - t * 0.09, -0.82 + Math.sin(a) * rad, Math.cos(a), 0.45, Math.sin(a), 0.028, 0.024, 0, mixRgb(FIRE, AMBER, t * 0.45), 0.98, pickTier(0.12));
		}
	}
	for (let i = 0; i < 180; i++) {
		const t = rand();
		const rad = 0.04 + t * 0.34;
		const a = rand() * Math.PI * 2;
		const rr = rad * Math.sqrt(rand());
		pushInt(1.07 + Math.cos(a) * rr, 1.26 - t * 0.42, -0.82 + Math.sin(a) * rr, 0, 0, 1, 0.042, 0.042, 0, mixRgb(LAMP_CORE, AMBER, t), (1 - t * 0.72) * 0.28, pickTier(0.18));
	}

	const chAng = 0.32;
	const ca = Math.cos(chAng);
	const sa = Math.sin(chAng);
	const chPt = (lx, ly, lz) => [0.50 + lx * ca - lz * sa, ly, 0.18 + lx * sa + lz * ca];
	stratifiedBox(-0.24, 0.24, 0.42, 0.48, -0.22, 0.22, ["top", "front", "left", "right"], 16, rand, (lx, ly, lz, nx, ny, nz, su, sv, face) => {
		const [wx, wy, wz] = chPt(lx, ly, lz);
		pushInt(wx, wy, wz, nx * ca - nz * sa, ny, nx * sa + nz * ca, su, sv, 0, shadeFace(CHAIR_SEAT, face), 0.98, pickTier(0.06));
	});
	stratifiedBox(-0.23, 0.23, 0.54, 0.92, 0.19, 0.24, ["front", "back", "top", "left", "right"], 14, rand, (lx, ly, lz, nx, ny, nz, su, sv, face) => {
		const [wx, wy, wz] = chPt(lx, ly, lz);
		pushInt(wx, wy, wz, nx * ca - nz * sa, ny, nx * sa + nz * ca, su, sv, 0, shadeFace(CHAIR_BACK, face), 0.98, pickTier(0.06));
	});
	for (const [lx, lz] of [[-0.19, -0.17], [0.19, -0.17], [-0.19, 0.17], [0.19, 0.17]]) {
		for (let i = 0; i < 12; i++) {
			const ly = 0.03 + (i / 11) * 0.40;
			const [wx, wy, wz] = chPt(lx, ly, lz);
			pushInt(wx, wy, wz, ca, 0, sa, 0.018, 0.028, 0, WOOD_DARK, 0.98, pickTier(0.1));
			pushInt(wx, wy, wz, -sa, 0, ca, 0.018, 0.028, 0, WOOD_DARK, 0.98, pickTier(0.1));
		}
	}

	const bookPalette = [0xc96444, 0x567a99, 0xd8a862, 0x4b7f68, 0x8d95a6, 0xb85942];
	for (let sIdx = 0; sIdx < 3; sIdx++) {
		const syBase = 0.88 + sIdx * 0.44;
		stratifiedBox(-1.42, -0.34, syBase, syBase + 0.035, -1.53, -1.24, ["top", "front"], 16, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
			pushInt(x, y, z, nx, ny, nz, su, sv, 0, shadeFace(WOOD_MID, f), 0.98, pickTier(0.08));
		});
		let bx = -1.36 + (sIdx % 2) * 0.08;
		for (let b = 0; b < 7 && bx < -0.52; b++) {
			const bw = range(0.055, 0.085);
			const bh = range(0.21, 0.30);
			const bCol = hexToRgb(bookPalette[(b + sIdx * 2) % bookPalette.length]);
			stratifiedBox(bx, bx + bw, syBase + 0.035, syBase + 0.035 + bh, -1.48, -1.30, ["front", "right", "top"], 18, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
				pushInt(x, y, z, nx, ny, nz, su, sv, 0, shadeFace(bCol, f), 0.98, pickTier(0.12));
			});
			bx += bw + range(0.015, 0.05);
		}
	}

	for (let r = 0; r < 6; r++) {
		const t = r / 5;
		const rad = 0.105 + t * 0.045;
		const y = 0.04 + t * 0.28;
		for (let i = 0; i < 16; i++) {
			const a = (i / 16) * Math.PI * 2;
			pushInt(-1.24 + Math.cos(a) * rad, y, 0.56 + Math.sin(a) * rad, Math.cos(a), 0.15, Math.sin(a), 0.028, 0.032, 0, hexToRgb(0xb86d4d), 0.98, pickTier(0.1));
		}
	}
	const leafGreens = [0x3d7b5c, 0x4b916c, 0x2f634a];
	for (let i = 0; i < 180; i++) {
		const a = i * 2.39996;
		const h = 0.34 + (i / 180) * 0.58;
		const rr = 0.05 + Math.sin((i / 180) * Math.PI) * 0.22;
		const col = hexToRgb(leafGreens[i % leafGreens.length]);
		pushInt(-1.24 + Math.cos(a) * rr, h, 0.56 + Math.sin(a) * rr, Math.cos(a), 0.55, Math.sin(a), 0.042, 0.022, a * 0.5, col, 0.96, pickTier(0.14));
	}

	const shell = packFieldRecords(shellRecs);
	const interior = packFieldRecords(interiorRecs);
	return {
		shell,
		interior,
		totalCount: shell.count + interior.count,
	};
}

/* =========================================================================
 * LAYER C: Distant Ellipsoids -> Full Room -> Volumetric Semantic Scan
 * Strictly painter-ordered back-to-front with crisp stratified 3D furniture
 * and 5 unmistakably recognizable Semantic Objects.
 * ========================================================================= */
export const SEMANTIC_ITEMS = [
	{
		id: 1,
		tone: "hazard",
		pos: [1.46, 0.80, -0.52],
		en: { name: "POWER STRIP", status: "HAZARD" },
		zh: { name: "排插过载", status: "危险隐患" },
	},
	{
		id: 2,
		tone: "hazard",
		pos: [-1.34, 0.72, -0.82],
		en: { name: "KETTLE & BOXES", status: "HAZARD" },
		zh: { name: "电水壶与纸箱", status: "危险隐患" },
	},
	{
		id: 3,
		tone: "safe",
		pos: [-0.98, 0.58, 1.32],
		en: { name: "EXTINGUISHER", status: "SAFE · CLEAR" },
		zh: { name: "灭火器", status: "正常可用" },
	},
	{
		id: 4,
		tone: "safe",
		pos: [0.08, 1.28, 1.60],
		en: { name: "EGRESS DOOR", status: "SAFE · 1.18M" },
		zh: { name: "疏散出口", status: "畅通 1.18m" },
	},
	{
		id: 5,
		tone: "nominal",
		pos: [0.76, 1.06, -1.16],
		en: { name: "STUDY MONITOR", status: "SAFE" },
		zh: { name: "桌面显示器", status: "低风险" },
	},
];

export function buildRoomData() {
	const { rand, range } = makeRng(20261225);
	const records = [];

	const FIRE = hexToRgb(0xff561f);
	const TANGERINE = hexToRgb(0xfe8737);
	const AMBER = hexToRgb(0xfeab3e);
	const SAFE_EMERALD = hexToRgb(0x34d399);
	const NOMINAL_CYAN = hexToRgb(0x7dd3fc);
	const SILVER = hexToRgb(0xd8dce4);

	const FLOOR_A = hexToRgb(0x303542);
	const FLOOR_WARM = hexToRgb(0x966e4d);
	const WALL_COOL = hexToRgb(0x4f5566);
	const WALL_WARM = hexToRgb(0xe4ab74);
	const WOOD_DARK = hexToRgb(0x6b4227);
	const WOOD_MID = hexToRgb(0xa46c3e);
	const WOOD_LIGHT = hexToRgb(0xcf8e57);
	const BED_FRAME = hexToRgb(0x4e3524);
	const BED_SHEET = hexToRgb(0x5d6782);
	const BED_BLANKET = hexToRgb(0x3e475e);
	const PILLOW_COL = hexToRgb(0xc8cdd8);
	const METAL_DARK = hexToRgb(0x282d38);
	const SLATE_ARCH = hexToRgb(0x333949);

	const makeFarOrigin = (delayBase) => {
		const az = range(0, Math.PI * 2);
		const el = range(-0.42, 0.72);
		const rad = range(11.0, 22.0);
		const fx = Math.cos(az) * Math.cos(el) * rad;
		const fy = Math.sin(el) * rad + 2.2;
		const fz = -Math.abs(Math.sin(az)) * rad * 0.85 - 3.0 + (rand() < 0.25 ? range(5, 11) : 0);
		const p = rand();
		const farCol = p < 0.34 ? FIRE : p < 0.62 ? TANGERINE : p < 0.84 ? AMBER : SILVER;
		return { fx, fy, fz, farCol, delay: clamp(delayBase + range(0, 0.12), 0, 0.52) };
	};

	const push = (tx, ty, tz, nx, ny, nz, su, sv, angle, optCol, semCol, alpha, semId, delayBase) => {
		const { fx, fy, fz, farCol, delay } = makeFarOrigin(delayBase);
		const { u, v } = makeTangentAxes(nx, ny, nz, su, sv, angle);
		records.push({
			fx, fy, fz, farCol, delay,
			tx, ty, tz,
			u, v,
			optCol, semCol,
			alpha,
			semId,
			phase: rand() * Math.PI * 2,
		});
	};

	/* 1) Stratified Floor + Back Wall + Right Wall + Baseboards/Caps (no detached hallway slab) */
	stratifiedRect(60, 48, -2.22, 2.22, -1.68, 1.62, 0.2, rand, (x, z, edgeX, edgeZ, stepX, stepZ) => {
		const dl = Math.hypot(x - 1.1, z + 0.56);
		const warm = clamp(1 - dl / 2.2, 0, 1);
		let col = mixRgb(FLOOR_A, FLOOR_WARM, clamp(Math.pow(warm, 1.3) * 0.88 + 0.02 * Math.sin(z * 10), 0, 1));
		let ao = 1.0;
		if (x > -2.06 && x < -0.60 && z > -1.50 && z < 0.20) ao *= 0.48;
		if (x > 0.48 && x < 2.02 && z > -1.36 && z < -0.14) ao *= 0.48;
		if (Math.hypot(x + 0.98, z - 1.32) < 0.22) ao *= 0.56;
		col = [col[0] * ao, col[1] * ao, col[2] * ao];
		push(x, 0.0, z, 0, 1, 0, Math.min(stepX * 1.48, edgeX * 0.9 + 0.022), Math.min(stepZ * 1.48, edgeZ * 0.9 + 0.022), 0, col, SLATE_ARCH, 0.96, 0, 0.02);
	});

	stratifiedRect(60, 42, -2.22, 2.22, 0.02, 2.32, 0.18, rand, (x, y, edgeX, edgeY, stepX, stepY) => {
		const dl = Math.hypot(x - 1.0, y - 1.2);
		const warm = clamp(1 - dl / 2.05, 0, 1);
		const cornerAO = clamp(0.76 + 0.24 * (1 - Math.exp(-Math.hypot(x - 2.22, y) * 1.2)), 0.76, 1);
		let col = mixRgb(WALL_COOL, WALL_WARM, clamp(Math.pow(warm, 1.25) * 0.94 + (rand() - 0.5) * 0.016, 0, 1));
		col = [col[0] * cornerAO, col[1] * cornerAO, col[2] * cornerAO];
		push(x, y, -1.68, 0, 0, 1, Math.min(stepX * 1.48, edgeX * 0.9 + 0.022), Math.min(stepY * 1.48, edgeY * 0.9 + 0.022), 0, col, SLATE_ARCH, 0.96, 0, 0.05);
	});

	stratifiedRect(50, 42, -1.68, 1.62, 0.02, 2.32, 0.18, rand, (z, y, edgeZ, edgeY, stepZ, stepY) => {
		const dl = Math.hypot(z + 0.56, y - 1.18);
		const warm = clamp(1 - dl / 1.95, 0, 1);
		const cornerAO = clamp(0.76 + 0.24 * (1 - Math.exp(-Math.hypot(z + 1.68, y) * 1.2)), 0.76, 1);
		let col = mixRgb(WALL_COOL, WALL_WARM, clamp(Math.pow(warm, 1.2) * 0.92 + (rand() - 0.5) * 0.016, 0, 1));
		col = [col[0] * cornerAO, col[1] * cornerAO, col[2] * cornerAO];
		push(2.22, y, z, -1, 0, 0, Math.min(stepZ * 1.48, edgeZ * 0.9 + 0.022), Math.min(stepY * 1.48, edgeY * 0.9 + 0.022), 0, col, SLATE_ARCH, 0.96, 0, 0.08);
	});

	for (let i = 0; i < 66; i++) {
		const x = -2.18 + (i / 65) * 4.36;
		push(x, 0.048, -1.665, 0, 0, 1, 0.045, 0.026, 0, hexToRgb(0x666d80), SLATE_ARCH, 0.95, 0, 0.1);
		push(x, 2.32, -1.68, 0, 1, 0, 0.045, 0.018, 0, hexToRgb(0x7c8396), SLATE_ARCH, 0.95, 0, 0.1);
	}
	for (let i = 0; i < 52; i++) {
		const z = -1.64 + (i / 51) * 3.24;
		push(2.205, 0.048, z, -1, 0, 0, 0.045, 0.026, 0, hexToRgb(0x666d80), SLATE_ARCH, 0.95, 0, 0.1);
		push(2.22, 2.32, z, 0, 1, 0, 0.018, 0.045, 0, hexToRgb(0x7c8396), SLATE_ARCH, 0.95, 0, 0.1);
	}

	/* 3) Crisp Stratified Room Furniture (Bed, Desk + Drawers, Lamp) */
	stratifiedBox(-2.02, -0.64, 0.04, 0.30, -1.46, 0.16, ["front", "right"], 12, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		push(x, y, z, nx, ny, nz, su, sv, 0, shadeFace(BED_FRAME, f), hexToRgb(0x282e3c), 0.97, 0, 0.16);
	});
	stratifiedBox(-1.98, -0.68, 0.30, 0.50, -1.42, 0.12, ["top", "front", "right"], 13, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		const isBlanket = z > -0.66;
		push(x, y, z, nx, ny, nz, su, sv, 0, shadeFace(isBlanket ? BED_BLANKET : BED_SHEET, f), hexToRgb(0x2f3646), 0.97, 0, 0.18);
	});
	stratifiedBox(-1.82, -0.84, 0.50, 0.62, -1.36, -1.04, ["top", "front", "right"], 13, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		push(x, y, z, nx, ny, nz, su, sv, 0, shadeFace(PILLOW_COL, f), hexToRgb(0x41495c), 0.97, 0, 0.2);
	});

	stratifiedBox(0.50, 2.00, 0.72, 0.77, -1.34, -0.18, ["top", "front", "left"], 15, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		const glow = clamp(1 - Math.hypot(x - 1.12, z + 0.80) / 0.85, 0, 1);
		let col = shadeFace(mixRgb(WOOD_MID, WOOD_LIGHT, 0.32), f);
		if (f === "top") col = mixRgb(col, hexToRgb(0xffe4ad), glow * 0.36);
		push(x, y, z, nx, ny, nz, su, sv, 0, col, hexToRgb(0x3a4152), 0.98, 0, 0.18);
	});
	stratifiedBox(1.54, 1.98, 0.02, 0.72, -1.30, -0.22, ["front", "left"], 13, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		const isSeam = Math.abs(y - 0.25) < 0.018 || Math.abs(y - 0.49) < 0.018;
		push(x, y, z, nx, ny, nz, su, sv, 0, isSeam ? hexToRgb(0x3a2415) : shadeFace(WOOD_DARK, f), hexToRgb(0x2c3240), 0.98, 0, 0.2);
	});
	for (const [lx, lz] of [[0.56, -1.28], [0.56, -0.26]]) {
		stratifiedBox(lx - 0.024, lx + 0.024, 0.02, 0.72, lz - 0.024, lz + 0.024, ["front", "left", "right"], 12, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
			push(x, y, z, nx, ny, nz, su, sv, 0, shadeFace(WOOD_DARK, f), hexToRgb(0x2c3240), 0.98, 0, 0.2);
		});
	}
	for (let i = 0; i < 40; i++) {
		const t = i / 39;
		push(1.12 - Math.sin(t * Math.PI * 0.55) * 0.14, 0.78 + t * 0.48, -0.82, 0, 0, 1, 0.016, 0.022, 0, TANGERINE, hexToRgb(0x4b5263), 0.96, 0, 0.24);
	}
	for (let i = 0; i < 64; i++) {
		const a = (i / 64) * Math.PI * 2;
		const r = ((i % 4) + 1) * 0.028;
		push(0.98 + Math.cos(a) * r, 1.28 - r * 0.5, -0.82 + Math.sin(a) * r, Math.cos(a), 0.4, Math.sin(a), 0.026, 0.022, 0, mixRgb(FIRE, AMBER, 0.45), hexToRgb(0x525a6c), 0.96, 0, 0.24);
	}

	/* 4) Front Partition Wall (flush full width, low-opacity cutaway with crisp doorway opening) */
	stratifiedRect(54, 30, -2.22, 2.22, 0.04, 2.32, 0.16, rand, (x, y, ex, ey, sx, sy) => {
		if (x > -0.46 && x < 0.60 && y < 1.88) return;
		const isFrame = Math.abs(x - 0.60) < 0.08 || Math.abs(x + 0.46) < 0.08 || Math.abs(y - 1.88) < 0.08;
		if (isFrame) return;
		push(x, y, 1.60, 0, 0, -1, Math.min(sx * 1.4, ex * 0.9 + 0.018), Math.min(sy * 1.4, ey * 0.9 + 0.018), 0, WALL_COOL, hexToRgb(0x282d39), 0.16, 0, 0.14);
	});

	/* 5) 5 UNMISTAKABLY RECOGNIZABLE SEMANTIC OBJECTS */
	// ID 1 — HAZARD: Power Strip Bar + 4 dark sockets + red switch + cord loop
	stratifiedBox(1.24, 1.68, 0.775, 0.82, -0.58, -0.45, ["top", "front", "left"], 28, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		const isSwitch = f === "top" && x > 1.28 && x < 1.34 && z > -0.54 && z < -0.49;
		const isSocket = f === "top" && x > 1.36 && x < 1.64 && Math.abs(((x - 1.36) * 14) % 1 - 0.5) < 0.22 && Math.abs(z + 0.515) < 0.04;
		const optCol = isSwitch ? FIRE : isSocket ? METAL_DARK : shadeFace(hexToRgb(0xc6beb4), f);
		const semCol = isSwitch ? AMBER : isSocket ? hexToRgb(0x551806) : FIRE;
		push(x, y, z, nx, ny, nz, su, sv, 0, optCol, semCol, 0.99, 1, 0.30);
	});
	for (let i = 0; i < 60; i++) {
		const t = i / 59;
		push(1.68 + Math.sin(t * Math.PI) * 0.14, 0.785, -0.52 - t * 0.28, 0, 1, 0, 0.018, 0.018, 0, METAL_DARK, TANGERINE, 0.96, 1, 0.32);
	}

	// ID 2 — HAZARD: Stacked Cardboard Boxes + Cylindrical Metallic Electric Kettle
	stratifiedBox(-1.66, -1.04, 0.50, 0.76, -1.08, -0.58, ["top", "front", "right"], 18, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		const isTape = f === "top" && Math.abs(z + 0.83) < 0.032;
		push(x, y, z, nx, ny, nz, su, sv, 0, isTape ? hexToRgb(0xcbb38b) : shadeFace(hexToRgb(0xb0865c), f), isTape ? AMBER : shadeFace(TANGERINE, f), 0.99, 2, 0.31);
	});
	stratifiedBox(-1.54, -1.16, 0.76, 0.96, -1.00, -0.68, ["top", "front", "right"], 18, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		push(x, y, z, nx, ny, nz, su, sv, 0, shadeFace(hexToRgb(0x9e744c), f), shadeFace(FIRE, f), 0.99, 2, 0.32);
	});
	for (let r = 0; r < 10; r++) {
		const t = r / 9;
		const rad = 0.088 * (1 - t * 0.16);
		const y = 0.77 + t * 0.24;
		for (let i = 0; i < 20; i++) {
			const a = (i / 20) * Math.PI * 2;
			push(-1.26 + Math.cos(a) * rad, y, -0.82 + Math.sin(a) * rad, Math.cos(a), 0.1, Math.sin(a), 0.022, 0.024, 0, SILVER, AMBER, 0.99, 2, 0.33);
		}
	}
	for (let i = 0; i < 18; i++) {
		const t = i / 17;
		push(-1.16 + Math.sin(t * Math.PI) * 0.05, 0.80 + t * 0.18, -0.82, 1, 0, 0, 0.015, 0.015, 0, METAL_DARK, FIRE, 0.98, 2, 0.33);
	}

	// ID 3 — SAFE: Crimson Dry-Powder Fire Extinguisher + White Label Band + Valve
	for (let r = 0; r < 18; r++) {
		const t = r / 17;
		const rad = t > 0.86 ? 0.095 * (1 - (t - 0.86) * 3.8) : 0.095;
		const y = 0.18 + t * 0.68;
		const isBand = t > 0.36 && t < 0.60;
		for (let i = 0; i < 22; i++) {
			const a = (i / 22) * Math.PI * 2;
			push(-0.98 + Math.cos(a) * rad, y, 1.32 + Math.sin(a) * rad, Math.cos(a), 0.08, Math.sin(a), 0.024, 0.032, 0, isBand ? SILVER : hexToRgb(0xd1382e), isBand ? hexToRgb(0xa7f3d0) : SAFE_EMERALD, 0.99, 3, 0.33);
		}
	}
	stratifiedBox(-1.02, -0.94, 0.86, 0.95, 1.28, 1.36, ["top", "front", "right"], 18, rand, (x, y, z, nx, ny, nz, su, sv) => {
		push(x, y, z, nx, ny, nz, su, sv, 0, METAL_DARK, hexToRgb(0x6ee7b7), 0.99, 3, 0.34);
	});

	// ID 4 — SAFE: Doorway Wood Frame + Clean Outlined Egress Clearance Zone
	stratifiedBox(-0.52, -0.44, 0.02, 1.92, 1.56, 1.64, ["front", "right"], 15, rand, (x, y, z, nx, ny, nz, su, sv) => {
		push(x, y, z, nx, ny, nz, su, sv, 0, WOOD_MID, SAFE_EMERALD, 0.98, 4, 0.33);
	});
	stratifiedBox(0.58, 0.66, 0.02, 1.92, 1.56, 1.64, ["front", "left"], 15, rand, (x, y, z, nx, ny, nz, su, sv) => {
		push(x, y, z, nx, ny, nz, su, sv, 0, WOOD_MID, SAFE_EMERALD, 0.98, 4, 0.33);
	});
	stratifiedBox(-0.52, 0.66, 1.84, 1.94, 1.56, 1.64, ["front", "top"], 15, rand, (x, y, z, nx, ny, nz, su, sv) => {
		push(x, y, z, nx, ny, nz, su, sv, 0, WOOD_MID, SAFE_EMERALD, 0.98, 4, 0.33);
	});
	for (let i = 0; i < 36; i++) {
		const u = i / 35;
		const px = -0.42 + u * 0.98;
		push(px, 0.022, 1.08, 0, 1, 0, 0.028, 0.022, 0, hexToRgb(0x4b5365), SAFE_EMERALD, 0.95, 4, 0.34);
		push(px, 0.022, 1.58, 0, 1, 0, 0.028, 0.022, 0, hexToRgb(0x4b5365), SAFE_EMERALD, 0.95, 4, 0.34);
	}
	for (let i = 0; i < 20; i++) {
		const u = i / 19;
		const pz = 1.08 + u * 0.50;
		push(-0.42, 0.022, pz, 0, 1, 0, 0.022, 0.028, 0, hexToRgb(0x4b5365), SAFE_EMERALD, 0.95, 4, 0.34);
		push(0.56, 0.022, pz, 0, 1, 0, 0.022, 0.028, 0, hexToRgb(0x4b5365), SAFE_EMERALD, 0.95, 4, 0.34);
	}
	for (let c = 0; c < 2; c++) {
		const cz = 1.24 + c * 0.16;
		for (let s = 0; s < 10; s++) {
			const off = (s / 9) * 0.16;
			push(0.07 - off, 0.022, cz - off * 0.5, 0, 1, 0, 0.022, 0.018, 0, hexToRgb(0x485164), SAFE_EMERALD, 0.85, 4, 0.35);
			push(0.07 + off, 0.022, cz - off * 0.5, 0, 1, 0, 0.022, 0.018, 0, hexToRgb(0x485164), SAFE_EMERALD, 0.85, 4, 0.35);
		}
	}

	// ID 5 — SAFE / NOMINAL: Widescreen Study Monitor + Stand
	stratifiedBox(0.68, 0.84, 0.775, 0.795, -1.20, -1.10, ["top", "front"], 16, rand, (x, y, z, nx, ny, nz, su, sv) => {
		push(x, y, z, nx, ny, nz, su, sv, 0, METAL_DARK, NOMINAL_CYAN, 0.98, 5, 0.33);
	});
	stratifiedBox(0.52, 1.00, 0.89, 1.22, -1.18, -1.15, ["front", "top", "left", "right"], 24, rand, (x, y, z, nx, ny, nz, su, sv, f) => {
		const isBezel = f !== "front" || x < 0.55 || x > 0.97 || y < 0.92 || y > 1.19;
		const optCol = isBezel ? METAL_DARK : mixRgb(hexToRgb(0x528db8), NOMINAL_CYAN, clamp((y - 0.92) / 0.27, 0, 1) * 0.55);
		const semCol = isBezel ? hexToRgb(0x38bdf8) : NOMINAL_CYAN;
		push(x, y, z, nx, ny, nz, su, sv, 0, optCol, semCol, 0.99, 5, 0.34);
	});

	const count = records.length;
	const farPos = new Float32Array(count * 3);
	const targetPos = new Float32Array(count * 3);
	const axisU = new Float32Array(count * 3);
	const axisV = new Float32Array(count * 3);
	const farColor = new Float32Array(count * 3);
	const optColor = new Float32Array(count * 3);
	const semColor = new Float32Array(count * 3);
	const alphas = new Float32Array(count);
	const semId = new Float32Array(count);
	const delays = new Float32Array(count);
	const phases = new Float32Array(count);

	for (let i = 0; i < count; i++) {
		const r = records[i];
		farPos[i * 3] = r.fx;
		farPos[i * 3 + 1] = r.fy;
		farPos[i * 3 + 2] = r.fz;
		targetPos[i * 3] = r.tx;
		targetPos[i * 3 + 1] = r.ty;
		targetPos[i * 3 + 2] = r.tz;
		axisU[i * 3] = r.u[0];
		axisU[i * 3 + 1] = r.u[1];
		axisU[i * 3 + 2] = r.u[2];
		axisV[i * 3] = r.v[0];
		axisV[i * 3 + 1] = r.v[1];
		axisV[i * 3 + 2] = r.v[2];
		farColor[i * 3] = r.farCol[0];
		farColor[i * 3 + 1] = r.farCol[1];
		farColor[i * 3 + 2] = r.farCol[2];
		optColor[i * 3] = r.optCol[0];
		optColor[i * 3 + 1] = r.optCol[1];
		optColor[i * 3 + 2] = r.optCol[2];
		semColor[i * 3] = r.semCol[0];
		semColor[i * 3 + 1] = r.semCol[1];
		semColor[i * 3 + 2] = r.semCol[2];
		alphas[i] = r.alpha;
		semId[i] = r.semId;
		delays[i] = r.delay;
		phases[i] = r.phase;
	}

	return {
		count,
		farPos,
		targetPos,
		axisU,
		axisV,
		farColor,
		optColor,
		semColor,
		alphas,
		semId,
		delays,
		phases,
	};
}
