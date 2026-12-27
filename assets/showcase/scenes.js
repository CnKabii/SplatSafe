/**
 * SplatSafe Exhibition Scene Data:
 *  - Layer A (buildPlaneData): 10,000 flat 3DGS exhibition splats forming the
 *    exact SplatSafe dual-ellipse + viewfinder bracket mark, pre-sorted for
 *    smooth GPU instanceCount sparsification down to ~550 balanced 3D spheres.
 *  - Layer B & C (loadSplatBinary): Parses `.ssplat` v1 binaries (64-byte header
 *    + 24 bytes/splat), decodes world-space Gaussians, precomputes the 6 unique
 *    entries of Σ = R S S^T R^T for exact WebGL2 EWA covariance projection, and
 *    packs RGBA32F/RGBA8 DataTextures ready for fast 16-bit counting depth sort.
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

function inRotEllipse(px, py, cx, cy, rx, ry, angleRad) {
	const dx = px - cx;
	const dy = py - cy;
	const c = Math.cos(-angleRad);
	const s = Math.sin(-angleRad);
	const lx = dx * c - dy * s;
	const ly = dx * s + dy * c;
	return (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1.0;
}

/* =========================================================================
 * Default Semantic Items (overridden dynamically by scenes-meta.json)
 * ========================================================================= */
export const SEMANTIC_ITEMS = [
	{
		id: 1,
		tone: "hazard",
		pos: [1.20, 0.85, -1.08],
		en: { name: "POWER STRIP", status: "HAZARD" },
		zh: { name: "排插过载", status: "危险隐患" },
	},
	{
		id: 2,
		tone: "hazard",
		pos: [-1.32, 0.65, 0.94],
		en: { name: "KETTLE & BOXES", status: "HAZARD" },
		zh: { name: "电水壶与纸箱", status: "危险隐患" },
	},
	{
		id: 3,
		tone: "safe",
		pos: [1.82, 0.48, -0.04],
		en: { name: "EXTINGUISHER", status: "SAFE · CLEAR" },
		zh: { name: "灭火器", status: "正常可用" },
	},
	{
		id: 4,
		tone: "safe",
		pos: [2.06, 1.12, 0.73],
		en: { name: "EGRESS DOOR", status: "CLEAR PATH" },
		zh: { name: "疏散门通道", status: "畅通无阻" },
	},
	{
		id: 5,
		tone: "nominal",
		pos: [0.52, 1.08, -1.36],
		en: { name: "WORKSTATION", status: "NOMINAL" },
		zh: { name: "电脑工作站", status: "状态正常" },
	},
];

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

	// 6) Architectural flat grid plane spanning the whole viewport
	while (records.length < TOTAL) {
		const mode = rand();
		if (mode < 0.46) {
			const vertical = rand() < 0.56;
			if (vertical) {
				const gx = Math.floor(range(-7, 8)) * 0.78;
				const gy = range(-3.2, 3.2);
				pushDetail(gx, gy, 0.018, 0.068, 0, SLATE_MID, range(0.12, 0.28), 0.0);
			} else {
				const gx = range(-5.6, 5.6);
				const gy = Math.floor(range(-4, 5)) * 0.78;
				pushDetail(gx, gy, 0.068, 0.018, 0, SLATE_MID, range(0.12, 0.28), 0.0);
			}
		} else if (mode < 0.74) {
			const gx = range(-5.6, 5.6);
			const gy = range(-3.2, 3.2);
			pushDetail(gx, gy, range(0.055, 0.14), range(0.032, 0.075), range(-0.4, 0.4), OBSIDIAN_HI, range(0.24, 0.48), 0.0);
		} else {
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
 * .ssplat v1 Binary Loader (64-byte header + 24 bytes/splat)
 * Precomputes 3D symmetric covariance Σ = R S S^T R^T for EWA projection.
 * ========================================================================= */
const SEMANTIC_COLORS_RGB = {
	0: [0.27, 0.30, 0.36], // Neutral slate architecture after scan
	1: [1.00, 0.34, 0.12], // HAZARD #ff561f (power strip)
	2: [1.00, 0.56, 0.18], // HAZARD #fe8e2e (kettle & boxes)
	3: [0.20, 0.83, 0.60], // SAFE #34d399 (extinguisher)
	4: [0.22, 0.82, 0.62], // SAFE #38d19e (egress door)
	5: [0.49, 0.83, 0.99], // NOMINAL #7dd3fc (workstation)
};

export async function loadSplatBinary(url, { mode = "field", isMobile = false, onProgress = null } = {}) {
	const resp = await fetch(url);
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${url}: HTTP ${resp.status}`);
	}

	const totalBytes = Number(resp.headers.get("content-length")) || 0;
	let arrayBuffer;
	if (resp.body && totalBytes > 0 && onProgress) {
		const reader = resp.body.getReader();
		const chunks = [];
		let loaded = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			chunks.push(value);
			loaded += value.byteLength;
			onProgress(Math.min(1, loaded / totalBytes));
		}
		const merged = new Uint8Array(loaded);
		let off = 0;
		for (const c of chunks) {
			merged.set(c, off);
			off += c.byteLength;
		}
		arrayBuffer = merged.buffer;
	} else {
		arrayBuffer = await resp.arrayBuffer();
		if (onProgress) onProgress(1);
	}

	// Transparently gunzip if magic bytes match gzip (0x1f 0x8b)
	const headBytes = new Uint8Array(arrayBuffer, 0, Math.min(2, arrayBuffer.byteLength));
	if (headBytes.length === 2 && headBytes[0] === 0x1f && headBytes[1] === 0x8b) {
		if (typeof DecompressionStream !== "function") {
			throw new Error("Browser does not support DecompressionStream('gzip')");
		}
		const ds = new DecompressionStream("gzip");
		const stream = new Blob([arrayBuffer]).stream().pipeThrough(ds);
		arrayBuffer = await new Response(stream).arrayBuffer();
	}

	const dv = new DataView(arrayBuffer);
	const u8 = new Uint8Array(arrayBuffer);
	const magic =
		String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
	if (magic !== "SSPL") {
		throw new Error(`Invalid .ssplat magic: ${magic}`);
	}
	const version = dv.getUint32(4, true);
	if (version !== 1 && version !== 2) {
		throw new Error(`Unsupported .ssplat version: ${version}`);
	}
	const rawCount = dv.getUint32(8, true);
	const flags = dv.getUint32(12, true);
	const minLogScale = dv.getFloat32(16, true);
	const maxLogScale = dv.getFloat32(20, true);
	const lsSpan = maxLogScale - minLogScale;

	let bboxCenter, bboxHalf, bminX = 0, bminY = 0, bminZ = 0, bspanX = 1, bspanY = 1, bspanZ = 1;
	if (version === 2) {
		bminX = dv.getFloat32(24, true);
		bminY = dv.getFloat32(28, true);
		bminZ = dv.getFloat32(32, true);
		bspanX = dv.getFloat32(36, true);
		bspanY = dv.getFloat32(40, true);
		bspanZ = dv.getFloat32(44, true);
		bboxCenter = [bminX + bspanX * 0.5, bminY + bspanY * 0.5, bminZ + bspanZ * 0.5];
		bboxHalf = [bspanX * 0.5, bspanY * 0.5, bspanZ * 0.5];
	} else {
		bboxCenter = [dv.getFloat32(24, true), dv.getFloat32(28, true), dv.getFloat32(32, true)];
		bboxHalf = [dv.getFloat32(36, true), dv.getFloat32(40, true), dv.getFloat32(44, true)];
	}

	// Cap splat count slightly on mobile GPUs while keeping uniform distribution
	const mobileCap = mode === "room" ? 42000 : 38000;
	const stride = isMobile && rawCount > mobileCap ? Math.ceil(rawCount / mobileCap) : 1;
	const count = stride === 1 ? rawCount : Math.ceil(rawCount / stride);

	const texWidth = 1024;
	const texHeight = Math.ceil(count / texWidth);
	const texSlots = texWidth * texHeight;

	// Texture payloads
	const posMeta = new Float32Array(texSlots * 4);   // xyz = pos, w = tier (field) or semId (room)
	const covA = new Float32Array(texSlots * 4);      // c00, c01, c02, c11
	const covB = new Float32Array(texSlots * 4);      // c12, c22, startRadius/delay, phase
	const colorAlpha = new Uint8Array(texSlots * 4);  // rgb, alpha
	const altPos = new Float32Array(texSlots * 4);    // field: sphere start pos; room: far flight pos
	const altColor = new Uint8Array(texSlots * 4);    // field: start tint; room: semantic class color

	// CPU positions copy for ultra-fast 16-bit counting depth sort
	const positions = new Float32Array(count * 3);

	const { rand, range } = makeRng(mode === "room" ? 88421 : 55109);
	const baseOff = 64;
	const warmPalette = [hexToRgb(0xff561f), hexToRgb(0xfe8737), hexToRgb(0xfeab3e), hexToRgb(0xcbd0d8), hexToRgb(0x5278a8)];

	const toI8 = (v) => (v > 127 ? v - 256 : v);
	let dst = 0;
	for (let src = 0; src < rawCount && dst < count; src += stride, dst++) {
		let px, py, pz, lsu0, lsu1, lsu2, qx, qy, qz, qw, r, g, b, a, meta;
		const dstNext = dst;
		if (dstNext > 0 && dstNext % 14000 === 0) {
			await new Promise((r) => setTimeout(r, 0));
		}
		if (version === 2) {
			const xq = u8[baseOff + src] | (u8[baseOff + rawCount + src] << 8);
			const yq = u8[baseOff + rawCount * 2 + src] | (u8[baseOff + rawCount * 3 + src] << 8);
			const zq = u8[baseOff + rawCount * 4 + src] | (u8[baseOff + rawCount * 5 + src] << 8);
			px = bminX + (xq / 65535) * bspanX;
			py = bminY + (yq / 65535) * bspanY;
			pz = bminZ + (zq / 65535) * bspanZ;
			lsu0 = u8[baseOff + rawCount * 6 + src];
			lsu1 = u8[baseOff + rawCount * 7 + src];
			lsu2 = u8[baseOff + rawCount * 8 + src];
			qx = toI8(u8[baseOff + rawCount * 9 + src]) / 127;
			qy = toI8(u8[baseOff + rawCount * 10 + src]) / 127;
			qz = toI8(u8[baseOff + rawCount * 11 + src]) / 127;
			qw = toI8(u8[baseOff + rawCount * 12 + src]) / 127;
			r = u8[baseOff + rawCount * 13 + src];
			g = u8[baseOff + rawCount * 14 + src];
			b = u8[baseOff + rawCount * 15 + src];
			a = u8[baseOff + rawCount * 16 + src];
			meta = u8[baseOff + rawCount * 17 + src];
		} else {
			const o = baseOff + src * 24;
			px = dv.getFloat32(o, true);
			py = dv.getFloat32(o + 4, true);
			pz = dv.getFloat32(o + 8, true);
			lsu0 = dv.getUint8(o + 12);
			lsu1 = dv.getUint8(o + 13);
			lsu2 = dv.getUint8(o + 14);
			qx = dv.getInt8(o + 15) / 127;
			qy = dv.getInt8(o + 16) / 127;
			qz = dv.getInt8(o + 17) / 127;
			qw = dv.getInt8(o + 18) / 127;
			r = dv.getUint8(o + 19);
			g = dv.getUint8(o + 20);
			b = dv.getUint8(o + 21);
			a = dv.getUint8(o + 22);
			meta = dv.getUint8(o + 23);
		}

		const sx = Math.exp(minLogScale + (lsu0 / 255) * lsSpan);
		const sy = Math.exp(minLogScale + (lsu1 / 255) * lsSpan);
		const sz = Math.exp(minLogScale + (lsu2 / 255) * lsSpan);
		const qlen = Math.hypot(qx, qy, qz, qw) || 1;
		qx /= qlen; qy /= qlen; qz /= qlen; qw /= qlen;

		// Rotation matrix R from quaternion (qx, qy, qz, qw)
		const xx = qx * qx, yy = qy * qy, zz = qz * qz;
		const xy = qx * qy, xz = qx * qz, yz = qy * qz;
		const wx = qw * qx, wy = qw * qy, wz = qw * qz;

		// M = R * diag(sx, sy, sz)
		const m00 = (1 - 2 * (yy + zz)) * sx;
		const m01 = (2 * (xy - wz)) * sy;
		const m02 = (2 * (xz + wy)) * sz;
		const m10 = (2 * (xy + wz)) * sx;
		const m11 = (1 - 2 * (xx + zz)) * sy;
		const m12 = (2 * (yz - wx)) * sz;
		const m20 = (2 * (xz - wy)) * sx;
		const m21 = (2 * (yz + wx)) * sy;
		const m22 = (1 - 2 * (xx + yy)) * sz;

		// Symmetric 3D covariance Σ = M * M^T
		const c00 = m00 * m00 + m01 * m01 + m02 * m02;
		const c01 = m00 * m10 + m01 * m11 + m02 * m12;
		const c02 = m00 * m20 + m01 * m21 + m02 * m22;
		const c11 = m10 * m10 + m11 * m11 + m12 * m12;
		const c12 = m10 * m20 + m11 * m21 + m12 * m22;
		const c22 = m20 * m20 + m21 * m21 + m22 * m22;

		positions[dst * 3] = px;
		positions[dst * 3 + 1] = py;
		positions[dst * 3 + 2] = pz;

		const k = dst * 4;
		posMeta[k] = px;
		posMeta[k + 1] = py;
		posMeta[k + 2] = pz;

		covA[k] = c00;
		covA[k + 1] = c01;
		covA[k + 2] = c02;
		covA[k + 3] = c11;

		covB[k] = c12;
		covB[k + 1] = c22;
		covB[k + 3] = rand() * Math.PI * 2; // phase

		colorAlpha[k] = r;
		colorAlpha[k + 1] = g;
		colorAlpha[k + 2] = b;
		colorAlpha[k + 3] = a;

		if (mode === "field") {
			const tier = meta / 255;
			posMeta[k + 3] = tier;
			// Multi-scale backlit sphere field swirling inward
			const theta = rand() * Math.PI * 2;
			const phi = Math.acos(range(-0.82, 0.82));
			const rad = range(2.9, 7.2);
			altPos[k] = bboxCenter[0] + rad * Math.sin(phi) * Math.cos(theta);
			altPos[k + 1] = bboxCenter[1] + rad * Math.cos(phi) * 0.72;
			altPos[k + 2] = bboxCenter[2] + rad * Math.sin(phi) * Math.sin(theta);
			const szRoll = rand();
			altPos[k + 3] = szRoll < 0.22 ? range(0.16, 0.26) : szRoll < 0.68 ? range(0.085, 0.15) : range(0.045, 0.085);
			covB[k + 2] = Math.max(sx, sy, sz);

			const tint = warmPalette[Math.floor(rand() * warmPalette.length)];
			altColor[k] = Math.round((r * 0.55 + tint[0] * 255 * 0.45));
			altColor[k + 1] = Math.round((g * 0.55 + tint[1] * 255 * 0.45));
			altColor[k + 2] = Math.round((b * 0.55 + tint[2] * 255 * 0.45));
			altColor[k + 3] = 255;
		} else {
			const semId = meta & 0x0f;
			const delayBucket = (meta >> 4) & 0x0f;
			posMeta[k + 3] = semId;
			covB[k + 2] = (delayBucket / 15) * 0.38; // stagger delay

			// Distant ellipsoids streaking inward from all directions
			const theta = rand() * Math.PI * 2;
			const elev = range(-0.28, 0.62);
			const dist = range(6.5, 13.5);
			altPos[k] = px * 0.4 + Math.cos(theta) * Math.cos(elev) * dist;
			altPos[k + 1] = py + Math.sin(elev) * dist * 0.55 + 1.2;
			altPos[k + 2] = pz * 0.4 + Math.sin(theta) * Math.cos(elev) * dist;
			altPos[k + 3] = Math.max(sx, sy, sz);

			const sc = SEMANTIC_COLORS_RGB[semId] || SEMANTIC_COLORS_RGB[0];
			if (semId === 0) {
				// Calm desaturated cool-slate architecture behind the scan plane
				const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
				altColor[k] = Math.round(clamp((lum * 0.46 + 0.14) * 255, 0, 255));
				altColor[k + 1] = Math.round(clamp((lum * 0.49 + 0.16) * 255, 0, 255));
				altColor[k + 2] = Math.round(clamp((lum * 0.56 + 0.21) * 255, 0, 255));
			} else {
				// Vibrant blended semantic glow preserving baked shading
				altColor[k] = Math.round(clamp((sc[0] * 0.80 + (r / 255) * 0.20) * 255, 0, 255));
				altColor[k + 1] = Math.round(clamp((sc[1] * 0.80 + (g / 255) * 0.20) * 255, 0, 255));
				altColor[k + 2] = Math.round(clamp((sc[2] * 0.80 + (b / 255) * 0.20) * 255, 0, 255));
			}
			altColor[k + 3] = 255;
		}
	}

	return {
		count,
		rawCount,
		flags,
		texWidth,
		texHeight,
		bboxCenter,
		bboxHalf,
		positions,
		posMeta,
		covA,
		covB,
		colorAlpha,
		altPos,
		altColor,
	};
}
