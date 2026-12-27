/**
 * True WebGL2 EWA 3D Gaussian Splatting Engine for SplatSafe.
 *   - Layer A: Flat 3DGS exhibition plane -> enlarged sparse 3D spheres -> radial gap unveil
 *   - Layer B: DataTexture EWA 3DGS room morphing smoothly from backlit multi-scale spheres
 *   - Layer C: DataTexture EWA 3DGS architectural audit room converging from distant streaking
 *              ellipsoids with diagonal volumetric optical scan & semantic hazard isolation
 * Uses exact 3D->2D covariance projection (Σ' = J W Σ W^T J^T + 0.3 I), eigen decomposition,
 * premultiplied alpha blending, and fast 16-bit counting depth sort back-to-front.
 */

import * as THREE from "../vendor/three.module.min.js";
import { buildPlaneData, loadSplatBinary, SEMANTIC_ITEMS } from "./scenes.js?v=14";

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function makeBaseQuadGeo() {
	const geo = new THREE.InstancedBufferGeometry();
	geo.setAttribute(
		"position",
		new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
	);
	geo.setIndex([0, 1, 2, 0, 2, 3]);
	return geo;
}

function makeDataTexFloat(data, w, h) {
	const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
	tex.minFilter = THREE.NearestFilter;
	tex.magFilter = THREE.NearestFilter;
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	tex.generateMipmaps = false;
	tex.needsUpdate = true;
	return tex;
}

function makeDataTexU8(data, w, h) {
	const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
	tex.minFilter = THREE.NearestFilter;
	tex.magFilter = THREE.NearestFilter;
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	tex.generateMipmaps = false;
	tex.needsUpdate = true;
	return tex;
}

function makeDummyTexFloat() {
	return makeDataTexFloat(new Float32Array(4), 1, 1);
}

function makeDummyTexU8() {
	return makeDataTexU8(new Uint8Array(4), 1, 1);
}

/** Fast O(N) 16-bit counting depth sort (back-to-front for alpha compositing) */
function createSorter(maxCount) {
	const BUCKETS = 65536;
	const counts = new Uint32Array(BUCKETS);
	const depths = new Float32Array(maxCount);
	const sorted = new Float32Array(maxCount);
	return {
		counts,
		depths,
		sorted,
		sort(positions, activeCount, camPos, camFwd) {
			const n = activeCount;
			const fx = camFwd.x;
			const fy = camFwd.y;
			const fz = camFwd.z;
			const cx = camPos.x;
			const cy = camPos.y;
			const cz = camPos.z;

			let dMin = Infinity;
			let dMax = -Infinity;
			for (let i = 0; i < n; i++) {
				const k = i * 3;
				const d = (positions[k] - cx) * fx + (positions[k + 1] - cy) * fy + (positions[k + 2] - cz) * fz;
				depths[i] = d;
				if (d < dMin) dMin = d;
				if (d > dMax) dMax = d;
			}
			const span = dMax - dMin;
			if (!(span > 1e-5)) {
				for (let i = 0; i < n; i++) sorted[i] = i;
				return sorted;
			}
			const inv = (BUCKETS - 1) / span;
			counts.fill(0);
			for (let i = 0; i < n; i++) {
				// Back-to-front: largest depth goes FIRST (bucket 0)
				const b = Math.min(BUCKETS - 1, Math.max(0, Math.floor((dMax - depths[i]) * inv)));
				counts[b]++;
			}
			let sum = 0;
			for (let b = 0; b < BUCKETS; b++) {
				const c = counts[b];
				counts[b] = sum;
				sum += c;
			}
			for (let i = 0; i < n; i++) {
				const b = Math.min(BUCKETS - 1, Math.max(0, Math.floor((dMax - depths[i]) * inv)));
				sorted[counts[b]++] = i;
			}
			return sorted;
		},
	};
}

export class SplatEngine {
	constructor(canvas, { isMobile = false, prefersReduced = false } = {}) {
		this.canvas = canvas;
		this.isMobile = isMobile;
		this.prefersReduced = prefersReduced;
		this.useWebGL = true;
		this.paused = false;
		this.hidden = false;
		this.rafId = 0;
		this.lastNow = performance.now();
		this.elapsed = 0;
		this.onFrame = null;

		this.semanticItems = SEMANTIC_ITEMS;
		this.fieldLayer = null;
		this.roomLayer = null;
		this.fieldMesh = null;
		this.fieldUniforms = null;
		this.roomMesh = null;
		this.roomUniforms = null;
		this.activePlaneCount = 10000;
		this.activeFieldCount = 0;
		this.activeRoomCount = 0;
		this.fieldLoadPct = 0;
		this.roomLoadPct = 0;
		this.fieldTier = "none"; // "none" | "lod0" | "hd"
		this.roomTier = "none";  // "none" | "lod0" | "hd"
		this.lastScrollMs = 0;

		this.state = {
			// Layer A (Act I + Transition 1)
			planeOpacity: 1.0,
			planeKeepRatio: 1.0,
			planeSizeMul: 1.0,
			planeSphereMode: 0.0,
			planeDepthSpread: 0.0,
			planeGapOpen: 0.0,
			planeGapExtra: 0.0,
			planeCamZ: 7.4,

			// Layer B (Act II + Transition 2)
			fieldFadeIn: 0.0,
			fieldFadeBoost: 0.0,
			fieldFadeOut: 1.0,
			fieldPrecision: 0.0,
			fieldMorph: 0.0,
			fieldSphereMix: 1.0,
			fieldYaw: -0.58,
			fieldPitch: 0.34,
			fieldDist: isMobile ? 8.8 : 6.15,
			fieldTx: isMobile ? 0.0 : -0.75,
			fieldTy: isMobile ? 1.15 : 0.88,
			fieldTz: 0.0,

			// Layer C (Act III + Transition 3)
			roomFadeIn: 0.0,
			roomEndFade: 1.0,
			roomConvergeIntro: 0.0,
			roomConvergeMain: 0.0,
			roomScanPos: -2.6,
			roomScanActive: 0.0,
			roomFocusId: 0.0,
			roomYaw: -0.58,
			roomPitch: 0.35,
			roomDist: isMobile ? 9.4 : 7.55,
			roomTx: isMobile ? 0.0 : -1.05,
			roomTy: isMobile ? 1.05 : 0.90,
			roomTz: 0.0,

			// Camera blend across Acts
			camBlendAB: 0.0,
			camBlendBC: 0.0,
		};

		this.pointer = { x: 0, y: 0, sx: 0, sy: 0 };
		this._tmpFwd = new THREE.Vector3();
		this._tmpPos = new THREE.Vector3();
		this._posA = new THREE.Vector3();
		this._tgtA = new THREE.Vector3();
		this._posB = new THREE.Vector3();
		this._tgtB = new THREE.Vector3();
		this._posC = new THREE.Vector3();
		this._tgtC = new THREE.Vector3();

		try {
			this.renderer = new THREE.WebGLRenderer({
				canvas,
				antialias: true,
				alpha: false,
				powerPreference: "high-performance",
			});
			this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
			this.renderer.setSize(window.innerWidth, window.innerHeight, false);
			this.renderer.setClearColor(0x07080c, 1);
		} catch (err) {
			console.warn("WebGL unavailable, falling back to 2D canvas:", err);
			this.useWebGL = false;
			this.initFallback2D();
			return;
		}

		this.scene = new THREE.Scene();
		this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 90);
		this.camera.position.set(0, 0, 7.4);

		this.initLayerA();
		this._initLayerBShell();
		this._initLayerCShell();
		this.updatePlaneIconLayout();

		this.boundResize = () => this.resize();
		this.boundVis = () => {
			this.hidden = document.hidden;
			this.lastNow = performance.now();
		};
		window.addEventListener("resize", this.boundResize);
		document.addEventListener("visibilitychange", this.boundVis);

		// Pre-compile all 3 layer shaders ONCE at boot (zero mid-scroll hitch)
		this.fieldMesh.visible = true;
		this.roomMesh.visible = true;
		this.renderer.compile(this.scene, this.camera);
		this.fieldMesh.visible = false;
		this.roomMesh.visible = false;
		this.renderOnce();
	}

	markScrollActivity() {
		this.lastScrollMs = performance.now();
	}

	_disposeLayerData(layer) {
		if (!layer) return;
		if (layer.geo) layer.geo.dispose();
		if (layer.textures) {
			for (const tex of layer.textures) {
				if (tex) tex.dispose();
			}
		}
	}

	_warmLayerTextures(mesh, geo) {
		const prevVis = mesh.visible;
		const prevCount = geo.instanceCount;
		const prevAutoClear = this.renderer.autoClear;
		mesh.visible = true;
		geo.instanceCount = 1;
		this.renderer.setScissorTest(true);
		this.renderer.setScissor(0, 0, 1, 1);
		this.renderer.autoClear = false;
		this.renderer.render(this.scene, this.camera);
		this.renderer.setScissorTest(false);
		this.renderer.autoClear = prevAutoClear;
		mesh.visible = prevVis;
		geo.instanceCount = prevCount;
	}

	_waitForScrollPause(mesh, maxWaitMs = 650) {
		if (!mesh || !mesh.visible) return Promise.resolve();
		if (performance.now() - this.lastScrollMs >= 180) return Promise.resolve();
		const start = performance.now();
		return new Promise((resolve) => {
			const check = () => {
				const now = performance.now();
				if (now - this.lastScrollMs >= 160 || now - start >= maxWaitMs) {
					resolve();
				} else {
					requestAnimationFrame(check);
				}
			};
			requestAnimationFrame(check);
		});
	}

	async loadAssets({ onMeta = null, onFieldState = null, onRoomState = null } = {}) {
		if (!this.useWebGL) return;

		// Tiny metadata loads immediately without blocking the queue
		fetch("./assets/showcase/scenes-meta.json?v=14")
			.then((r) => (r.ok ? r.json() : null))
			.then((meta) => {
				if (meta && Array.isArray(meta.semanticItems)) {
					this.semanticItems = meta.semanticItems;
					if (onMeta) onMeta(this.semanticItems);
				}
			})
			.catch((err) => console.error("scenes-meta.json failed:", err));

		// Strictly prioritized sequential background queue (zero bandwidth contention on slow links):
		//  1) Act II LOD0 (~185 KB) -> instant preview
		//  2) Act III LOD0 (~195 KB) -> instant preview
		//  3) Act II HD   (~605 KB) -> seamless hot-swap
		//  4) Act III HD  (~620 KB) -> seamless hot-swap
		const fetchMountField = async (url, tier, scaleMul) => {
			try {
				const data = await loadSplatBinary(url, {
					mode: "field",
					isMobile: this.isMobile,
					onProgress: (p) => {
						if (this.fieldTier === "none") {
							this.fieldLoadPct = p;
							if (onFieldState) onFieldState();
						}
					},
				});
				if (tier === "hd") await this._waitForScrollPause(this.fieldMesh, 650);
				this.initLayerBFromSplat(data, { scaleMul });
				this.fieldTier = tier;
				this.fieldLoadPct = 1;
				this.updateCameraAndUniforms();
				if (this.fieldLayer) this._maybeSortLayer(this.fieldLayer, this.activeFieldCount, { force: true });
				this.renderOnce();
				if (onFieldState) onFieldState();
			} catch (err) {
				console.error(`Act II ${tier} failed:`, err);
			}
		};

		const fetchMountRoom = async (url, tier, scaleMul) => {
			try {
				const data = await loadSplatBinary(url, {
					mode: "room",
					isMobile: this.isMobile,
					onProgress: (p) => {
						if (this.roomTier === "none") {
							this.roomLoadPct = p;
							if (onRoomState) onRoomState();
						}
					},
				});
				if (tier === "hd") await this._waitForScrollPause(this.roomMesh, 650);
				this.initLayerCFromSplat(data, { scaleMul });
				this.roomTier = tier;
				this.roomLoadPct = 1;
				this.updateCameraAndUniforms();
				if (this.roomLayer) this._maybeSortLayer(this.roomLayer, this.activeRoomCount, { force: true });
				this.renderOnce();
				if (onRoomState) onRoomState();
			} catch (err) {
				console.error(`Act III ${tier} failed:`, err);
			}
		};

		await fetchMountField("./assets/showcase/act2-room-lod0.ssplat.gz?v=14", "lod0", 1.74);
		await fetchMountRoom("./assets/showcase/act3-audit-lod0.ssplat.gz?v=14", "lod0", 1.78);
		await fetchMountField("./assets/showcase/act2-room.ssplat.gz?v=14", "hd", 1.38);
		await fetchMountRoom("./assets/showcase/act3-audit.ssplat.gz?v=14", "hd", 1.42);
	}

	initLayerA() {
		const data = buildPlaneData();
		this.planeTotal = data.count;
		const geo = makeBaseQuadGeo();
		geo.setAttribute("aCenter", new THREE.InstancedBufferAttribute(data.centers, 3));
		geo.setAttribute("aScale", new THREE.InstancedBufferAttribute(data.scales, 2));
		geo.setAttribute("aRot", new THREE.InstancedBufferAttribute(data.rots, 1));
		geo.setAttribute("aColor", new THREE.InstancedBufferAttribute(data.colors, 3));
		geo.setAttribute("aAlpha", new THREE.InstancedBufferAttribute(data.alphas, 1));
		geo.setAttribute("aRank", new THREE.InstancedBufferAttribute(data.ranks, 1));
		geo.setAttribute("aDepthOffset", new THREE.InstancedBufferAttribute(data.depths, 1));
		geo.setAttribute("aRadialDir", new THREE.InstancedBufferAttribute(data.radialDirs, 2));
		geo.setAttribute("aIsIcon", new THREE.InstancedBufferAttribute(data.isIcon, 1));
		geo.instanceCount = data.count;

		this.planeUniforms = {
			uTime: { value: 0 },
			uOpacity: { value: 1 },
			uKeepRatio: { value: 1 },
			uSizeMul: { value: 1 },
			uSphereMode: { value: 0 },
			uDepthSpread: { value: 0 },
			uGapOpen: { value: 0 },
			uParallax: { value: new THREE.Vector2(0, 0) },
			uIconOffset: { value: new THREE.Vector2(2.2, 0.02) },
			uIconScale: { value: 1.52 },
		};

		const mat = new THREE.ShaderMaterial({
			uniforms: this.planeUniforms,
			transparent: true,
			depthWrite: false,
			depthTest: false,
			blending: THREE.NormalBlending,
			vertexShader: /* glsl */ `
				attribute vec3 aCenter;
				attribute vec2 aScale;
				attribute float aRot;
				attribute vec3 aColor;
				attribute float aAlpha;
				attribute float aRank;
				attribute float aDepthOffset;
				attribute vec2 aRadialDir;
				attribute float aIsIcon;

				uniform float uTime;
				uniform float uKeepRatio;
				uniform float uSizeMul;
				uniform float uSphereMode;
				uniform float uDepthSpread;
				uniform float uGapOpen;
				uniform vec2 uParallax;
				uniform vec2 uIconOffset;
				uniform float uIconScale;

				varying vec2 vUv;
				varying vec3 vColor;
				varying float vAlpha;
				varying float vSphere;

				void main() {
					vUv = position.xy;
					float keepFade = smoothstep(uKeepRatio + 0.032, max(0.0, uKeepRatio - 0.015), aRank);
					vec2 baseXY = mix(aCenter.xy, aCenter.xy * uIconScale + uIconOffset, aIsIcon);
					vec2 rDir = length(baseXY) > 0.001 ? normalize(baseXY) : aRadialDir;

					vec3 pos = vec3(baseXY, aCenter.z);
					pos.z += aDepthOffset * uDepthSpread;

					float driftAmp = uSphereMode * 0.14;
					pos.x += sin(uTime * 0.55 + aRank * 37.0) * driftAmp + uParallax.x * (0.08 + uDepthSpread * 0.22) * (0.5 + max(0.0, aDepthOffset) * 0.18);
					pos.y += cos(uTime * 0.48 + aRank * 29.0) * driftAmp + uParallax.y * (0.06 + uDepthSpread * 0.18) * (0.5 + max(0.0, aDepthOffset) * 0.18);

					float pushWeight = 2.65 + max(0.0, aDepthOffset) * 1.15;
					pos.xy += rDir * uGapOpen * pushWeight;

					vec4 mvCenter = modelViewMatrix * vec4(pos, 1.0);
					vec2 baseScale = aScale * mix(1.0, uIconScale, aIsIcon);
					float iso = max(baseScale.x, baseScale.y);
					vec2 sc = mix(baseScale, vec2(iso * 1.08), uSphereMode) * uSizeMul;
					sc = min(sc, vec2(1.45));

					float c = cos(aRot * (1.0 - uSphereMode));
					float s = sin(aRot * (1.0 - uSphereMode));
					vec2 local = position.xy * sc;
					mvCenter.xy += vec2(local.x * c - local.y * s, local.x * s + local.y * c);

					gl_Position = projectionMatrix * mvCenter;
					float nearFade = smoothstep(0.18, 1.1, -mvCenter.z);
					vColor = aColor;
					vAlpha = aAlpha * keepFade * nearFade;
					vSphere = uSphereMode;
				}
			`,
			fragmentShader: /* glsl */ `
				uniform float uOpacity;
				varying vec2 vUv;
				varying vec3 vColor;
				varying float vAlpha;
				varying float vSphere;

				void main() {
					float r2 = dot(vUv, vUv);
					if (r2 > 1.0) discard;
					float gauss = exp(-r2 * 5.8);
					float nz = sqrt(max(0.0, 1.0 - r2));
					vec3 n = vec3(vUv.x, vUv.y, nz);
					float diff = max(0.0, dot(n, normalize(vec3(-0.42, 0.55, 0.72))));
					float rim = pow(1.0 - nz, 2.4);
					float sphereEdge = smoothstep(1.0, 0.76, sqrt(r2));
					vec3 sphereCol = vColor * (0.48 + 0.62 * diff) + mix(vColor, vec3(1.0, 0.88, 0.74), 0.35) * rim * 0.52;
					float sphereAlpha = sphereEdge * (0.42 + 0.44 * nz + 0.25 * rim);
					vec3 finalCol = mix(vColor, sphereCol, vSphere);
					float finalA = mix(gauss, sphereAlpha, vSphere) * vAlpha * uOpacity;
					if (finalA < 0.015) discard;
					gl_FragColor = vec4(finalCol, finalA);
				}
			`,
		});

		this.planeGeo = geo;
		this.planeMesh = new THREE.Mesh(geo, mat);
		this.planeMesh.frustumCulled = false;
		this.planeMesh.renderOrder = 30;
		this.scene.add(this.planeMesh);
	}

	_ewaProjectionGlsl() {
		return /* glsl */ `
			void projectEwaQuad(
				vec3 worldPos,
				vec3 covDiag,
				vec3 covOff,
				float splatScaleMul,
				vec2 quadCorner,
				out vec4 clipPos,
				out vec4 mvCenter,
				out vec2 gaussUv
			) {
				mvCenter = viewMatrix * vec4(worldPos, 1.0);
				float vz = max(0.15, -mvCenter.z);

				// View-space Jacobian J of perspective projection (camera looks down -Z, vz = -mv.z)
				// Column-major constructor: col0, col1, col2
				float focalX = projectionMatrix[0][0] * uViewport.x * 0.5;
				float focalY = projectionMatrix[1][1] * uViewport.y * 0.5;
				vec2 lim = 1.3 * vec2(uViewport.x / (2.0 * focalX), uViewport.y / (2.0 * focalY));
				vec2 txy = clamp(mvCenter.xy / vz, -lim, lim);

				mat3 J = mat3(
					focalX / vz, 0.0, 0.0,
					0.0, focalY / vz, 0.0,
					(focalX * txy.x) / vz, (focalY * txy.y) / vz, 0.0
				);

				mat3 W = mat3(viewMatrix);
				mat3 Vrk = mat3(
					covDiag.x, covOff.x, covOff.y,
					covOff.x, covDiag.y, covOff.z,
					covOff.y, covOff.z, covDiag.z
				) * (splatScaleMul * splatScaleMul);

				mat3 T = J * W;
				mat3 cov2d = T * Vrk * transpose(T);

				// Standard EWA 0.3px^2 anti-aliasing low-pass filter
				float a = cov2d[0][0] + 0.3;
				float b = cov2d[0][1];
				float d = cov2d[1][1] + 0.3;

				float mid = 0.5 * (a + d);
				float rad = sqrt(max(0.1, (a - d) * (a - d) * 0.25 + b * b));
				float l1 = max(0.1, mid + rad);
				float l2 = max(0.1, mid - rad);

				vec2 majDir = abs(b) > 1e-4 ? normalize(vec2(b, l1 - a)) : (a >= d ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
				vec2 minDir = vec2(-majDir.y, majDir.x);

				// 2.83 sigma extent (sqrt(8 * lambda)) capped for crisp detail & GPU fill rate
				float s1 = min(220.0, sqrt(8.0 * l1));
				float s2 = min(220.0, sqrt(8.0 * l2));

				vec2 pxOffset = (majDir * (quadCorner.x * s1) + minDir * (quadCorner.y * s2));
				clipPos = projectionMatrix * mvCenter;
				clipPos.xy += (pxOffset * 2.0 / uViewport) * clipPos.w;
				gaussUv = quadCorner * 2.0;
			}
		`;
	}

	_initLayerBShell() {
		const geo = makeBaseQuadGeo();
		const indexAttr = new THREE.InstancedBufferAttribute(new Float32Array([0]), 1);
		indexAttr.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute("aSplatIndex", indexAttr);
		geo.instanceCount = 1;

		const texPosMeta = makeDummyTexFloat();
		const texCovA = makeDummyTexFloat();
		const texCovB = makeDummyTexFloat();
		const texColor = makeDummyTexU8();
		const texAltPos = makeDummyTexFloat();
		const texAltCol = makeDummyTexU8();

		const pr = this.renderer.getPixelRatio();
		this.fieldUniforms = {
			uTexPosMeta: { value: texPosMeta },
			uTexCovA: { value: texCovA },
			uTexCovB: { value: texCovB },
			uTexColor: { value: texColor },
			uTexAltPos: { value: texAltPos },
			uTexAltCol: { value: texAltCol },
			uTexWidth: { value: 1 },
			uViewport: { value: new THREE.Vector2(window.innerWidth * pr, window.innerHeight * pr) },
			uTime: { value: this.elapsed },
			uOpacity: { value: 0 },
			uPrecision: { value: this.state.fieldPrecision },
			uMorph: { value: this.state.fieldMorph },
			uSphereMix: { value: this.state.fieldSphereMix },
			uScaleMul: { value: 1.38 },
		};

		const mat = new THREE.ShaderMaterial({
			glslVersion: THREE.GLSL3,
			uniforms: this.fieldUniforms,
			transparent: true,
			depthWrite: false,
			depthTest: false,
			blending: THREE.CustomBlending,
			blendSrc: THREE.OneFactor,
			blendDst: THREE.OneMinusSrcAlphaFactor,
			blendSrcAlpha: THREE.OneFactor,
			blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
			vertexShader: /* glsl */ `
				in float aSplatIndex;
				uniform sampler2D uTexPosMeta;
				uniform sampler2D uTexCovA;
				uniform sampler2D uTexCovB;
				uniform sampler2D uTexColor;
				uniform sampler2D uTexAltPos;
				uniform sampler2D uTexAltCol;
				uniform float uTexWidth;
				uniform vec2 uViewport;
				uniform float uTime;
				uniform float uPrecision;
				uniform float uMorph;
				uniform float uSphereMix;
				uniform float uScaleMul;

				out vec2 vUv;
				out vec3 vColor;
				out float vAlpha;
				out float vSphere;

				${this._ewaProjectionGlsl()}

				void main() {
					int idx = int(aSplatIndex + 0.5);
					int w = int(uTexWidth + 0.5);
					ivec2 tc = ivec2(idx % w, idx / w);

					vec4 pm = texelFetch(uTexPosMeta, tc, 0);
					vec4 ca = texelFetch(uTexCovA, tc, 0);
					vec4 cb = texelFetch(uTexCovB, tc, 0);
					vec4 colA = texelFetch(uTexColor, tc, 0);
					vec4 ap = texelFetch(uTexAltPos, tc, 0);
					vec4 aCol = texelFetch(uTexAltCol, tc, 0);

					vec3 targetPos = pm.xyz;
					float tier = pm.w;
					vec3 startPos = ap.xyz;
					float startRad = ap.w;
					float phase = cb.w;

					float tierVis = smoothstep(tier - 0.04, tier + 0.03, uPrecision + 0.08);
					float mStart = tier * 0.28 + sin(phase) * 0.03;
					float localM = smoothstep(mStart, mStart + 0.62, uMorph);
					float swirl = sin(localM * 3.1415926) * (0.45 + 0.5 * tier);

					vec3 pos = mix(startPos, targetPos, localM);
					float ang = swirl * 0.62;
					float cs = cos(ang);
					float sn = sin(ang);
					vec2 xz = pos.xz;
					pos.xz = mix(xz, vec2(xz.x * cs - xz.y * sn, xz.x * sn + xz.y * cs), swirl * 0.42);
					pos.y += sin(uTime * 0.5 + phase) * mix(0.22, 0.002, localM);
					pos.x += cos(uTime * 0.36 + phase * 1.3) * mix(0.14, 0.001, localM);

					vec4 ewaClip;
					vec4 mvCenter;
					vec2 gaussUv;
					projectEwaQuad(
						pos,
						vec3(ca.x, ca.w, cb.y),
						vec3(ca.y, ca.z, cb.x),
						uScaleMul,
						position.xy,
						ewaClip,
						mvCenter,
						gaussUv
					);

					if (mvCenter.z > -0.24 || tierVis < 0.004) {
						gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
						vUv = vec2(0.0);
						vColor = vec3(0.0);
						vAlpha = 0.0;
						vSphere = 0.0;
						return;
					}

					// Backlit sphere billboard when in Act II opening field
					float billRad = min(startRad, max(0.05, (-mvCenter.z) * 0.145));
					vec4 mvBill = mvCenter + vec4(position.xy * billRad, 0.0, 0.0);
					vec4 billClip = projectionMatrix * mvBill;

					gl_Position = mix(billClip, ewaClip, localM);
					vUv = mix(position.xy, gaussUv, localM);
					vColor = mix(aCol.rgb, colA.rgb, smoothstep(0.10, 0.78, localM));
					float nearFade = smoothstep(0.25, 0.9, -mvCenter.z);
					vAlpha = colA.a * tierVis * mix(0.75, 1.0, localM) * nearFade;
					vSphere = mix(uSphereMix, 0.0, localM * 0.96);
				}
			`,
			fragmentShader: /* glsl */ `
				precision highp float;
				uniform float uOpacity;
				in vec2 vUv;
				in vec3 vColor;
				in float vAlpha;
				in float vSphere;
				out vec4 fragColor;

				void main() {
					float r2 = dot(vUv, vUv);
					float maxR = mix(4.0, 1.0, vSphere);
					if (r2 > maxR) discard;

					float gauss = exp(-r2 * 1.12);

					float sr2 = min(1.0, r2);
					float nz = sqrt(max(0.0, 1.0 - sr2));
					vec3 n = vec3(vUv.x, vUv.y, nz);
					float diff = max(0.0, dot(n, normalize(vec3(-0.35, 0.58, 0.74))));
					float rim = pow(1.0 - nz, 2.2);
					float sEdge = smoothstep(1.0, 0.70, sqrt(sr2));
					vec3 sCol = vColor * (0.44 + 0.66 * diff) + mix(vColor, vec3(1.0, 0.9, 0.78), 0.32) * rim * 0.55;
					float sAlpha = sEdge * (0.38 + 0.42 * nz + 0.25 * rim);

					vec3 col = mix(vColor, sCol, vSphere);
					float a = clamp(mix(gauss, sAlpha, vSphere) * vAlpha * uOpacity, 0.0, 1.0);
					if (a < 0.008) discard;
					fragColor = vec4(col * a, a);
				}
			`,
		});

		this.fieldMesh = new THREE.Mesh(geo, mat);
		this.fieldMesh.frustumCulled = false;
		this.fieldMesh.renderOrder = 18;
		this.fieldMesh.visible = false;
		this.scene.add(this.fieldMesh);
		this._fieldDummy = { geo, textures: [texPosMeta, texCovA, texCovB, texColor, texAltPos, texAltCol] };
	}

	initLayerBFromSplat(data, { scaleMul = 1.38 } = {}) {
		if (this.fieldLayer) {
			this._disposeLayerData(this.fieldLayer);
			this.fieldLayer = null;
		} else if (this._fieldDummy) {
			this._disposeLayerData(this._fieldDummy);
			this._fieldDummy = null;
		}

		const geo = makeBaseQuadGeo();
		const indexArr = new Float32Array(data.count);
		for (let i = 0; i < data.count; i++) indexArr[i] = i;
		const indexAttr = new THREE.InstancedBufferAttribute(indexArr, 1);
		indexAttr.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute("aSplatIndex", indexAttr);
		geo.instanceCount = Math.min(2000, data.count);

		const texPosMeta = makeDataTexFloat(data.posMeta, data.texWidth, data.texHeight);
		const texCovA = makeDataTexFloat(data.covA, data.texWidth, data.texHeight);
		const texCovB = makeDataTexFloat(data.covB, data.texWidth, data.texHeight);
		const texColor = makeDataTexU8(data.colorAlpha, data.texWidth, data.texHeight);
		const texAltPos = makeDataTexFloat(data.altPos, data.texWidth, data.texHeight);
		const texAltCol = makeDataTexU8(data.altColor, data.texWidth, data.texHeight);

		this.fieldUniforms.uTexPosMeta.value = texPosMeta;
		this.fieldUniforms.uTexCovA.value = texCovA;
		this.fieldUniforms.uTexCovB.value = texCovB;
		this.fieldUniforms.uTexColor.value = texColor;
		this.fieldUniforms.uTexAltPos.value = texAltPos;
		this.fieldUniforms.uTexAltCol.value = texAltCol;
		this.fieldUniforms.uTexWidth.value = data.texWidth;
		this.fieldUniforms.uScaleMul.value = scaleMul;
		this.fieldMesh.geometry = geo;

		this._warmLayerTextures(this.fieldMesh, geo);

		this.fieldLayer = {
			data,
			geo,
			mesh: this.fieldMesh,
			uniforms: this.fieldUniforms,
			indexAttr,
			textures: [texPosMeta, texCovA, texCovB, texColor, texAltPos, texAltCol],
			sorter: createSorter(data.count),
			lastSortDir: new THREE.Vector3(0, 0, -1),
			lastSortCount: -1,
			lastSortMs: 0,
		};
	}

	_initLayerCShell() {
		const geo = makeBaseQuadGeo();
		const indexAttr = new THREE.InstancedBufferAttribute(new Float32Array([0]), 1);
		indexAttr.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute("aSplatIndex", indexAttr);
		geo.instanceCount = 1;

		const texPosMeta = makeDummyTexFloat();
		const texCovA = makeDummyTexFloat();
		const texCovB = makeDummyTexFloat();
		const texColor = makeDummyTexU8();
		const texAltPos = makeDummyTexFloat();
		const texAltCol = makeDummyTexU8();

		const pr = this.renderer.getPixelRatio();
		this.roomUniforms = {
			uTexPosMeta: { value: texPosMeta },
			uTexCovA: { value: texCovA },
			uTexCovB: { value: texCovB },
			uTexColor: { value: texColor },
			uTexAltPos: { value: texAltPos },
			uTexAltCol: { value: texAltCol },
			uTexWidth: { value: 1 },
			uViewport: { value: new THREE.Vector2(window.innerWidth * pr, window.innerHeight * pr) },
			uTime: { value: this.elapsed },
			uOpacity: { value: 0 },
			uConverge: { value: 0 },
			uScanPos: { value: this.state.roomScanPos },
			uScanActive: { value: this.state.roomScanActive },
			uFocusId: { value: this.state.roomFocusId },
			uScaleMul: { value: 1.42 },
		};

		const mat = new THREE.ShaderMaterial({
			glslVersion: THREE.GLSL3,
			uniforms: this.roomUniforms,
			transparent: true,
			depthWrite: false,
			depthTest: false,
			blending: THREE.CustomBlending,
			blendSrc: THREE.OneFactor,
			blendDst: THREE.OneMinusSrcAlphaFactor,
			blendSrcAlpha: THREE.OneFactor,
			blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
			vertexShader: /* glsl */ `
				in float aSplatIndex;
				uniform sampler2D uTexPosMeta;
				uniform sampler2D uTexCovA;
				uniform sampler2D uTexCovB;
				uniform sampler2D uTexColor;
				uniform sampler2D uTexAltPos;
				uniform sampler2D uTexAltCol;
				uniform float uTexWidth;
				uniform vec2 uViewport;
				uniform float uTime;
				uniform float uConverge;
				uniform float uScanPos;
				uniform float uScanActive;
				uniform float uFocusId;
				uniform float uScaleMul;

				out vec2 vUv;
				out vec3 vColor;
				out float vAlpha;

				${this._ewaProjectionGlsl()}

				void main() {
					int idx = int(aSplatIndex + 0.5);
					int w = int(uTexWidth + 0.5);
					ivec2 tc = ivec2(idx % w, idx / w);

					vec4 pm = texelFetch(uTexPosMeta, tc, 0);
					vec4 ca = texelFetch(uTexCovA, tc, 0);
					vec4 cb = texelFetch(uTexCovB, tc, 0);
					vec4 colA = texelFetch(uTexColor, tc, 0);
					vec4 ap = texelFetch(uTexAltPos, tc, 0);
					vec4 sCol = texelFetch(uTexAltCol, tc, 0);

					vec3 targetPos = pm.xyz;
					float semId = pm.w;
					vec3 farPos = ap.xyz;
					float mag = ap.w;
					float delay = cb.z;
					float phase = cb.w;

					float localC = smoothstep(delay, delay + 0.50, uConverge);
					float easeC = 1.0 - pow(1.0 - localC, 3.0);

					vec3 pos = mix(farPos, targetPos, easeC);
					pos.y += sin(easeC * 3.1415926) * (1.15 + sin(phase) * 0.55);

					vec4 ewaClip;
					vec4 mvCenter;
					vec2 gaussUv;
					projectEwaQuad(
						pos,
						vec3(ca.x, ca.w, cb.y),
						vec3(ca.y, ca.z, cb.x),
						uScaleMul,
						position.xy,
						ewaClip,
						mvCenter,
						gaussUv
					);

					if (mvCenter.z > -0.24 || localC < 0.01) {
						gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
						vUv = vec2(0.0);
						vColor = vec3(0.0);
						vAlpha = 0.0;
						return;
					}

					// 3:1 streaking ellipsoid while flying inward from afar
					vec2 flightDir = normalize(targetPos.xy - farPos.xy + vec2(0.001));
					vec2 flightPerp = vec2(-flightDir.y, flightDir.x);
					vec2 streak = flightDir * (position.x * max(0.05, mag * 4.5)) + flightPerp * (position.y * max(0.018, mag * 1.4));
					vec4 billClip = projectionMatrix * (mvCenter + vec4(streak, 0.0, 0.0));

					gl_Position = mix(billClip, ewaClip, easeC);
					vUv = mix(position.xy * 1.75, gaussUv, easeC);

					vec3 farTint = mix(vec3(0.95, 0.42, 0.16), vec3(0.75, 0.80, 0.88), fract(phase * 0.37));
					vec3 col = mix(farTint, colA.rgb, smoothstep(0.28, 0.90, easeC));
					float alpha = colA.a * smoothstep(0.02, 0.32, localC);

					float diag = dot(targetPos.xz, vec2(0.68, -0.72)) + 1.4;
					float waveDist = abs(diag - uScanPos);
					float ribbon = smoothstep(0.42, 0.0, waveDist) * uScanActive;
					float scanned = smoothstep(uScanPos + 0.12, uScanPos - 0.36, diag) * uScanActive;

					bool isSem = semId > 0.5;
					if (isSem) {
						col = mix(col, sCol.rgb, scanned);
						if (semId < 2.5) {
							float pulse = 0.94 + 0.16 * sin(uTime * 2.8 + semId);
							alpha = mix(alpha, min(1.0, alpha * 1.25 * pulse), scanned);
							col = mix(col, col * (1.05 + 0.14 * sin(uTime * 2.8 + semId)), scanned);
						} else {
							alpha = mix(alpha, min(1.0, alpha * 1.12), scanned);
						}
					} else {
						col = mix(col, sCol.rgb, scanned * 0.88);
						alpha *= mix(1.0, 0.56, scanned);
					}

					if (uFocusId > 0.5) {
						float match = step(abs(semId - uFocusId), 0.25);
						alpha *= mix(0.26, 1.32, match);
						col = mix(col, col * 1.22, match * 0.45);
					}

					vec3 scanCol = mix(vec3(1.0, 0.34, 0.12), vec3(1.0, 0.82, 0.48), smoothstep(0.42, 0.0, waveDist));
					col = mix(col, scanCol, ribbon * 0.88);
					alpha = min(1.0, alpha + ribbon * 0.38);

					vColor = col;
					vAlpha = alpha * smoothstep(0.2, 0.9, -mvCenter.z);
				}
			`,
			fragmentShader: /* glsl */ `
				precision highp float;
				uniform float uOpacity;
				in vec2 vUv;
				in vec3 vColor;
				in float vAlpha;
				out vec4 fragColor;

				void main() {
					float r2 = dot(vUv, vUv);
					if (r2 > 4.0) discard;
					float g = exp(-r2 * 1.12);
					float a = clamp(g * vAlpha * uOpacity, 0.0, 1.0);
					if (a < 0.008) discard;
					fragColor = vec4(vColor * a, a);
				}
			`,
		});

		this.roomMesh = new THREE.Mesh(geo, mat);
		this.roomMesh.frustumCulled = false;
		this.roomMesh.renderOrder = 10;
		this.roomMesh.visible = false;
		this.scene.add(this.roomMesh);
		this._roomDummy = { geo, textures: [texPosMeta, texCovA, texCovB, texColor, texAltPos, texAltCol] };
	}

	initLayerCFromSplat(data, { scaleMul = 1.42 } = {}) {
		if (this.roomLayer) {
			this._disposeLayerData(this.roomLayer);
			this.roomLayer = null;
		} else if (this._roomDummy) {
			this._disposeLayerData(this._roomDummy);
			this._roomDummy = null;
		}

		const geo = makeBaseQuadGeo();
		const indexArr = new Float32Array(data.count);
		for (let i = 0; i < data.count; i++) indexArr[i] = i;
		const indexAttr = new THREE.InstancedBufferAttribute(indexArr, 1);
		indexAttr.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute("aSplatIndex", indexAttr);
		geo.instanceCount = data.count;

		const texPosMeta = makeDataTexFloat(data.posMeta, data.texWidth, data.texHeight);
		const texCovA = makeDataTexFloat(data.covA, data.texWidth, data.texHeight);
		const texCovB = makeDataTexFloat(data.covB, data.texWidth, data.texHeight);
		const texColor = makeDataTexU8(data.colorAlpha, data.texWidth, data.texHeight);
		const texAltPos = makeDataTexFloat(data.altPos, data.texWidth, data.texHeight);
		const texAltCol = makeDataTexU8(data.altColor, data.texWidth, data.texHeight);

		this.roomUniforms.uTexPosMeta.value = texPosMeta;
		this.roomUniforms.uTexCovA.value = texCovA;
		this.roomUniforms.uTexCovB.value = texCovB;
		this.roomUniforms.uTexColor.value = texColor;
		this.roomUniforms.uTexAltPos.value = texAltPos;
		this.roomUniforms.uTexAltCol.value = texAltCol;
		this.roomUniforms.uTexWidth.value = data.texWidth;
		this.roomUniforms.uScaleMul.value = scaleMul;
		this.roomMesh.geometry = geo;

		this._warmLayerTextures(this.roomMesh, geo);

		this.roomLayer = {
			data,
			geo,
			mesh: this.roomMesh,
			uniforms: this.roomUniforms,
			indexAttr,
			textures: [texPosMeta, texCovA, texCovB, texColor, texAltPos, texAltCol],
			sorter: createSorter(data.count),
			lastSortDir: new THREE.Vector3(0, 0, -1),
			lastSortCount: -1,
			lastSortMs: 0,
		};
		this.activeRoomCount = data.count;
	}

	_maybeSortLayer(layer, activeCount, { force = false, skipDirectionSort = false } = {}) {
		if (!layer || activeCount <= 0) return;
		const countChanged = Math.abs(activeCount - layer.lastSortCount) > Math.max(400, activeCount * 0.04);
		if (skipDirectionSort && !force && layer.lastSortCount >= 0 && !countChanged) return;

		this.camera.getWorldDirection(this._tmpFwd);
		const dot = this._tmpFwd.dot(layer.lastSortDir);
		const now = performance.now();
		if (!force && !countChanged && (dot > 0.9985 || (now - layer.lastSortMs < 48 && dot > 0.985))) return;

		this._tmpPos.copy(this.camera.position);
		const sorted = layer.sorter.sort(layer.data.positions, activeCount, this._tmpPos, this._tmpFwd);
		layer.indexAttr.array.set(sorted.subarray(0, activeCount), 0);
		if (typeof layer.indexAttr.clearUpdateRanges === "function") {
			layer.indexAttr.clearUpdateRanges();
			layer.indexAttr.addUpdateRange(0, activeCount);
		} else if (layer.indexAttr.updateRange) {
			layer.indexAttr.updateRange.offset = 0;
			layer.indexAttr.updateRange.count = activeCount;
		}
		layer.indexAttr.needsUpdate = true;
		layer.lastSortDir.copy(this._tmpFwd);
		layer.lastSortCount = activeCount;
		layer.lastSortMs = now;
	}

	initFallback2D() {
		this.ctx2d = this.canvas.getContext("2d");
		this.resize();
	}

	renderFallback2D() {
		if (!this.ctx2d) return;
		const w = this.canvas.width;
		const h = this.canvas.height;
		const ctx = this.ctx2d;
		ctx.fillStyle = "#07080c";
		ctx.fillRect(0, 0, w, h);
		const grad = ctx.createRadialGradient(w * 0.65, h * 0.45, 20, w * 0.65, h * 0.45, w * 0.42);
		grad.addColorStop(0, "rgba(255, 86, 31, 0.28)");
		grad.addColorStop(0.5, "rgba(254, 135, 55, 0.08)");
		grad.addColorStop(1, "rgba(7, 8, 12, 0)");
		ctx.fillStyle = grad;
		ctx.fillRect(0, 0, w, h);
	}

	updatePlaneIconLayout() {
		if (!this.useWebGL || !this.planeUniforms) return;
		const w = window.innerWidth;
		const h = Math.max(1, window.innerHeight);
		const aspect = w / h;
		const halfH = 7.4 * Math.tan((42 * Math.PI) / 360);
		const halfW = halfH * aspect;

		if (w < 760 || aspect < 0.85) {
			this.planeUniforms.uIconOffset.value.set(0.0, 1.08);
			this.planeUniforms.uIconScale.value = Math.min(1.02, halfW * 0.72);
		} else {
			this.planeUniforms.uIconScale.value = Math.min(1.52, halfW * 0.37);
			this.planeUniforms.uIconOffset.value.set(halfW * 0.49, 0.02);
		}
	}

	resize() {
		const w = window.innerWidth;
		const h = window.innerHeight;
		const narrow = w < 900;
		const crossedMobile = narrow !== this.isMobile;
		this.isMobile = narrow;
		if (!this.useWebGL) {
			this.canvas.width = w;
			this.canvas.height = h;
			this.renderFallback2D();
			return;
		}
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.updatePlaneIconLayout();
		if (crossedMobile) {
			this.state.fieldTx = narrow ? 0.0 : -0.75;
			this.state.fieldTy = narrow ? 1.15 : 0.88;
			this.state.fieldDist = narrow ? 8.8 : 6.15;
			this.state.roomTx = narrow ? 0.0 : -1.05;
			this.state.roomTy = narrow ? 1.05 : 0.90;
			this.state.roomDist = narrow ? 9.4 : 7.55;
		}
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		this.renderer.setSize(w, h, false);
		const pr = this.renderer.getPixelRatio();
		if (this.fieldUniforms) this.fieldUniforms.uViewport.value.set(w * pr, h * pr);
		if (this.roomUniforms) this.roomUniforms.uViewport.value.set(w * pr, h * pr);
		if (!this.paused) this.renderOnce();
	}

	setPointerNdc(x, y) {
		this.pointer.x = x;
		this.pointer.y = y;
	}

	setPaused(paused) {
		this.paused = paused;
		this.lastNow = performance.now();
	}

	updateCameraAndUniforms() {
		const st = this.state;
		const idleAmp = this.prefersReduced ? 0 : 1;

		this.pointer.sx += (this.pointer.x - this.pointer.sx) * 0.06;
		this.pointer.sy += (this.pointer.y - this.pointer.sy) * 0.06;

		// Update virtual camera first so depth sort uses exact latest view direction (zero allocations)
		const ax = this.pointer.sx * 0.14 * idleAmp;
		const ay = this.pointer.sy * 0.08 * idleAmp;
		const posA = this._posA.set(ax, ay, st.planeCamZ);
		const tgtA = this._tgtA.set(0, 0, 0);

		const idleB = Math.sin(this.elapsed * 0.34) * 0.045 * idleAmp;
		const yawB = st.fieldYaw + idleB + this.pointer.sx * 0.09 * idleAmp;
		const pitB = clamp(st.fieldPitch + this.pointer.sy * 0.05 * idleAmp, 0.08, 1.05);
		const cosB = Math.cos(pitB);
		const posB = this._posB.set(
			st.fieldTx + st.fieldDist * cosB * Math.sin(yawB),
			st.fieldTy + st.fieldDist * Math.sin(pitB),
			st.fieldTz + st.fieldDist * cosB * Math.cos(yawB),
		);
		const tgtB = this._tgtB.set(st.fieldTx, st.fieldTy, st.fieldTz);

		const yawC = st.roomYaw;
		const pitC = clamp(st.roomPitch, 0.08, 1.12);
		const cosC = Math.cos(pitC);
		const posC = this._posC.set(
			st.roomTx + st.roomDist * cosC * Math.sin(yawC),
			st.roomTy + st.roomDist * Math.sin(pitC),
			st.roomTz + st.roomDist * cosC * Math.cos(yawC),
		);
		const tgtC = this._tgtC.set(st.roomTx, st.roomTy, st.roomTz);

		const ab = clamp(st.camBlendAB, 0, 1);
		const bc = clamp(st.camBlendBC, 0, 1);
		this.camera.position.copy(posA.lerp(posB, ab).lerp(posC, bc));
		this.camera.lookAt(tgtA.lerp(tgtB, ab).lerp(tgtC, bc));
		this.camera.updateMatrixWorld();

		// Layer A dynamic GPU sparsification
		const planeInstances = clamp(
			Math.floor(this.planeTotal * Math.min(1.0, st.planeKeepRatio + 0.035)),
			240,
			this.planeTotal,
		);
		this.planeGeo.instanceCount = planeInstances;
		this.planeMesh.visible = st.planeOpacity > 0.008;
		this.planeUniforms.uTime.value = this.elapsed;
		this.planeUniforms.uOpacity.value = st.planeOpacity;
		this.planeUniforms.uKeepRatio.value = st.planeKeepRatio;
		this.planeUniforms.uSizeMul.value = st.planeSizeMul;
		this.planeUniforms.uSphereMode.value = st.planeSphereMode;
		this.planeUniforms.uDepthSpread.value = st.planeDepthSpread;
		this.planeUniforms.uGapOpen.value = st.planeGapOpen + st.planeGapExtra * 0.85;
		this.planeUniforms.uParallax.value.set(this.pointer.sx * idleAmp, this.pointer.sy * idleAmp);
		this.activePlaneCount = planeInstances;

		// Layer B: True EWA 3DGS room ramping from 1,800 -> full count
		const fieldOpacity = clamp((st.fieldFadeIn + st.fieldFadeBoost) * st.fieldFadeOut, 0, 1);
		if (this.fieldLayer) {
			const fl = this.fieldLayer;
			const prec = clamp(st.fieldPrecision, 0, 1);
			const fieldInstances = clamp(
				Math.floor(1800 + (fl.data.count - 1800) * prec),
				Math.min(1800, fl.data.count),
				fl.data.count,
			);
			const showField = fieldOpacity > 0.008;
			fl.mesh.visible = showField;
			fl.geo.instanceCount = fieldInstances;
			fl.uniforms.uTime.value = this.elapsed;
			fl.uniforms.uOpacity.value = fieldOpacity;
			fl.uniforms.uPrecision.value = st.fieldPrecision;
			fl.uniforms.uMorph.value = st.fieldMorph;
			fl.uniforms.uSphereMix.value = st.fieldSphereMix;
			if (showField) {
				this._maybeSortLayer(fl, fieldInstances, { skipDirectionSort: st.fieldMorph < 0.12 });
			}
			this.activeFieldCount = fieldInstances;
		}

		// Layer C: True EWA 3DGS semantic audit room
		const roomOpacity = clamp(st.roomFadeIn * st.roomEndFade, 0, 1);
		if (this.roomLayer) {
			const rl = this.roomLayer;
			const showRoom = roomOpacity > 0.008;
			rl.mesh.visible = showRoom;
			rl.uniforms.uTime.value = this.elapsed;
			rl.uniforms.uOpacity.value = roomOpacity;
			rl.uniforms.uConverge.value = clamp(st.roomConvergeIntro + st.roomConvergeMain, 0, 1);
			rl.uniforms.uScanPos.value = st.roomScanPos;
			rl.uniforms.uScanActive.value = st.roomScanActive;
			rl.uniforms.uFocusId.value = st.roomFocusId;
			if (showRoom) this._maybeSortLayer(rl, rl.data.count);
			this.activeRoomCount = rl.data.count;
		}
	}

	renderOnce() {
		if (!this.useWebGL) {
			this.renderFallback2D();
			return;
		}
		this.updateCameraAndUniforms();
		this.renderer.render(this.scene, this.camera);
		if (this.onFrame) this.onFrame();
	}

	start() {
		const tick = (now) => {
			this.rafId = requestAnimationFrame(tick);
			const dt = Math.min(0.05, Math.max(0, (now - this.lastNow) * 0.001));
			this.lastNow = now;
			if (!this.paused && !this.hidden) {
				this.elapsed += dt;
			}
			if (!this.hidden) {
				this.renderOnce();
			}
		};
		this.lastNow = performance.now();
		this.rafId = requestAnimationFrame(tick);
	}

	dispose() {
		if (this.rafId) cancelAnimationFrame(this.rafId);
		window.removeEventListener("resize", this.boundResize);
		document.removeEventListener("visibilitychange", this.boundVis);
		this._disposeLayerData(this.fieldLayer || this._fieldDummy);
		this._disposeLayerData(this.roomLayer || this._roomDummy);
		if (this.planeGeo) this.planeGeo.dispose();
		if (this.planeMesh) this.planeMesh.material.dispose();
		if (this.fieldMesh) this.fieldMesh.material.dispose();
		if (this.roomMesh) this.roomMesh.material.dispose();
		if (this.renderer) this.renderer.dispose();
	}
}
