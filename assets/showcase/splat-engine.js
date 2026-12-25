/**
 * WebGL2 Three.js Instanced 3D Gaussian Splatting Engine for SplatSafe.
 * Renders 3 dedicated, hardware-accelerated GLSL ShaderMaterial layers:
 *   - Layer A: Flat 3DGS exhibition plane -> enlarged sparse 3D spheres -> radial gap unveil
 *   - Layer B: Multi-scale sphere field -> precision 3DGS architectural study model + COLMAP frustums
 *   - Layer C: Distant ellipsoids -> full cutaway room -> volumetric scan -> semantic classification
 * Includes dynamic GPU instanceCount throttling, visibilitychange pausing, WCAG pause toggle,
 * and a minimal Canvas 2D fallback if WebGL is unavailable.
 */

import * as THREE from "../vendor/three.module.min.js";
import { buildPlaneData, buildFieldData, buildRoomData } from "./scenes.js?v=7";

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

		// Live animation state controlled directly by GSAP ScrollTrigger + orbit drag
		this.state = {
			// Layer A (Act I + Transition 1)
			planeOpacity: 1.0,
			planeKeepRatio: 1.0,
			planeSizeMul: 1.0,
			planeSphereMode: 0.0,
			planeDepthSpread: 0.0,
			planeGapOpen: 0.0,
			planeCamZ: 7.4,

			// Layer B (Act II + Transition 2)
			fieldOpacity: 0.0,
			fieldPrecision: 0.0,
			fieldMorph: 0.0,
			fieldSphereMix: 1.0,
			fieldColmap: 0.0,
			fieldYaw: -0.58,
			fieldPitch: 0.36,
			fieldDist: isMobile ? 7.4 : 6.4,
			fieldTx: isMobile ? 0.0 : -0.75,
			fieldTy: isMobile ? 0.62 : 0.88,
			fieldTz: 0.0,

			// Layer C (Act III + Transition 3)
			roomOpacity: 0.0,
			roomConverge: 0.0,
			roomScanPos: -2.4,
			roomScanActive: 0.0,
			roomWireOpacity: 0.0,
			roomFocusId: 0.0,
			roomYaw: -0.62,
			roomPitch: 0.35,
			roomDist: isMobile ? 9.6 : 7.85,
			roomTx: isMobile ? 0.0 : -1.15,
			roomTy: isMobile ? 1.15 : 0.92,
			roomTz: 0.0,

			// Which virtual camera owns the perspective projection
			camBlendAB: 0.0, // 0 = plane, 1 = field
			camBlendBC: 0.0, // 0 = A/B, 1 = room
		};

		this.pointer = { x: 0, y: 0, sx: 0, sy: 0 };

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
		this.initLayerB();
		this.initLayerC();
		this.updatePlaneIconLayout();

		this.boundResize = () => this.resize();
		this.boundVis = () => {
			this.hidden = document.hidden;
			this.lastNow = performance.now();
		};
		window.addEventListener("resize", this.boundResize);
		document.addEventListener("visibilitychange", this.boundVis);

		this.renderer.compile(this.scene, this.camera);
		this.renderOnce();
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

					// Smooth fade-out per instance as sparsification advances
					float keepFade = smoothstep(uKeepRatio + 0.032, max(0.0, uKeepRatio - 0.015), aRank);

					// Dynamically position & scale SplatSafe emblem relative to viewport aspect
					vec2 baseXY = mix(aCenter.xy, aCenter.xy * uIconScale + uIconOffset, aIsIcon);
					vec2 rDir = length(baseXY) > 0.001 ? normalize(baseXY) : aRadialDir;

					// Gentle drift when lifted into loose 3D spheres
					vec3 pos = vec3(baseXY, aCenter.z);
					pos.z += aDepthOffset * uDepthSpread;

					float driftAmp = uSphereMode * 0.14;
					pos.x += sin(uTime * 0.55 + aRank * 37.0) * driftAmp + uParallax.x * (0.08 + uDepthSpread * 0.22) * (0.5 + max(0.0, aDepthOffset) * 0.18);
					pos.y += cos(uTime * 0.48 + aRank * 29.0) * driftAmp + uParallax.y * (0.06 + uDepthSpread * 0.18) * (0.5 + max(0.0, aDepthOffset) * 0.18);

					// Radially part spheres outward so gaps unveil Act II behind them
					float pushWeight = 2.65 + max(0.0, aDepthOffset) * 1.15;
					pos.xy += rDir * uGapOpen * pushWeight;

					vec4 mvCenter = modelViewMatrix * vec4(pos, 1.0);

					// Blend from crisp anisotropic flat ellipse -> rounded 3D sphere billboard
					vec2 baseScale = aScale * mix(1.0, uIconScale, aIsIcon);
					float iso = max(baseScale.x, baseScale.y);
					vec2 sc = mix(baseScale, vec2(iso * 1.08), uSphereMode) * uSizeMul;
					// Slight compensation so enlarged distant spheres remain sculptural, never huge washes
					sc = min(sc, vec2(1.45));

					float c = cos(aRot * (1.0 - uSphereMode));
					float s = sin(aRot * (1.0 - uSphereMode));
					vec2 local = position.xy * sc;
					vec2 rotPos = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
					mvCenter.xy += rotPos;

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

					// Crisp flat Gaussian kernel
					float gauss = exp(-r2 * 5.8);

					// Lit translucent 3D sphere with Fresnel rim
					float nz = sqrt(max(0.0, 1.0 - r2));
					vec3 n = vec3(vUv.x, vUv.y, nz);
					vec3 lDir = normalize(vec3(-0.42, 0.55, 0.72));
					float diff = max(0.0, dot(n, lDir));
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

	initLayerB() {
		const data = buildFieldData(this.isMobile);
		this.fieldShellTotal = data.shell.count;
		this.fieldInteriorTotal = data.interior.count;
		this.fieldTotal = data.totalCount;

		const makeFieldGeo = (d) => {
			const g = makeBaseQuadGeo();
			g.setAttribute("aStartPos", new THREE.InstancedBufferAttribute(d.startPos, 3));
			g.setAttribute("aTargetPos", new THREE.InstancedBufferAttribute(d.targetPos, 3));
			g.setAttribute("aAxisU", new THREE.InstancedBufferAttribute(d.axisU, 3));
			g.setAttribute("aAxisV", new THREE.InstancedBufferAttribute(d.axisV, 3));
			g.setAttribute("aStartRadius", new THREE.InstancedBufferAttribute(d.startRadius, 1));
			g.setAttribute("aStartColor", new THREE.InstancedBufferAttribute(d.startColor, 3));
			g.setAttribute("aTargetColor", new THREE.InstancedBufferAttribute(d.targetColor, 3));
			g.setAttribute("aAlpha", new THREE.InstancedBufferAttribute(d.alphas, 1));
			g.setAttribute("aTier", new THREE.InstancedBufferAttribute(d.tiers, 1));
			g.setAttribute("aPhase", new THREE.InstancedBufferAttribute(d.phases, 1));
			return g;
		};

		this.fieldShellGeo = makeFieldGeo(data.shell);
		this.fieldShellGeo.instanceCount = Math.min(800, this.fieldShellTotal);
		this.fieldInteriorGeo = makeFieldGeo(data.interior);
		this.fieldInteriorGeo.instanceCount = Math.min(600, this.fieldInteriorTotal);

		this.fieldUniforms = {
			uTime: { value: 0 },
			uOpacity: { value: 0 },
			uPrecision: { value: 0 },
			uMorph: { value: 0 },
			uSphereMix: { value: 1 },
		};

		const mat = new THREE.ShaderMaterial({
			uniforms: this.fieldUniforms,
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			blending: THREE.NormalBlending,
			vertexShader: /* glsl */ `
				attribute vec3 aStartPos;
				attribute vec3 aTargetPos;
				attribute vec3 aAxisU;
				attribute vec3 aAxisV;
				attribute float aStartRadius;
				attribute vec3 aStartColor;
				attribute vec3 aTargetColor;
				attribute float aAlpha;
				attribute float aTier;
				attribute float aPhase;

				uniform float uTime;
				uniform float uPrecision;
				uniform float uMorph;
				uniform float uSphereMix;

				varying vec2 vUv;
				varying vec3 vColor;
				varying float vAlpha;
				varying float vSphere;

				void main() {
					vUv = position.xy;

					// Progressive tier appearance
					float tierVis = smoothstep(aTier - 0.04, aTier + 0.03, uPrecision + 0.08);

					// Staggered curved swirl convergence from sphere background -> 3DGS model
					float mStart = aTier * 0.28 + sin(aPhase) * 0.03;
					float localM = smoothstep(mStart, mStart + 0.62, uMorph);
					float swirl = sin(localM * 3.1415926) * (0.45 + 0.5 * aTier);

					vec3 pos = mix(aStartPos, aTargetPos, localM);
					float ca = cos(swirl * 0.65);
					float sa = sin(swirl * 0.65);
					vec2 xz = pos.xz;
					pos.xz = mix(pos.xz, vec2(xz.x * ca - xz.y * sa, xz.x * sa + xz.y * ca), swirl * 0.42);
					pos.y += sin(uTime * 0.5 + aPhase) * mix(0.18, 0.002, localM);
					pos.x += cos(uTime * 0.36 + aPhase * 1.3) * mix(0.12, 0.001, localM);

					// True 3D world-space surface quad (eliminates oblique wavy screen-snapping ribs)
					vec4 mvLanded = modelViewMatrix * vec4(pos + position.x * aAxisU + position.y * aAxisV, 1.0);
					// Billboarded translucent sphere in view space
					vec4 mvCenter = modelViewMatrix * vec4(pos, 1.0);
					vec4 mvBill = mvCenter + vec4(position.xy * aStartRadius, 0.0, 0.0);

					vec4 mvFinal = mix(mvBill, mvLanded, localM);
					gl_Position = projectionMatrix * mvFinal;

					vColor = mix(aStartColor, aTargetColor, smoothstep(0.10, 0.78, localM));
					vAlpha = aAlpha * tierVis * mix(0.72, 1.0, localM) * smoothstep(0.25, 1.0, -mvCenter.z);
					vSphere = mix(uSphereMix, 0.0, localM * 0.96);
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

					// Velvety 3DGS Gaussian kernel blending smoothly across stratified faces
					float gauss = exp(-r2 * 2.0);

					// Backlit multi-scale translucent sphere
					float nz = sqrt(max(0.0, 1.0 - r2));
					vec3 n = vec3(vUv.x, vUv.y, nz);
					vec3 lDir = normalize(vec3(-0.35, 0.58, 0.74));
					float diff = max(0.0, dot(n, lDir));
					float rim = pow(1.0 - nz, 2.2);
					float sEdge = smoothstep(1.0, 0.72, sqrt(r2));
					vec3 sCol = vColor * (0.42 + 0.68 * diff) + mix(vColor, vec3(1.0, 0.9, 0.78), 0.32) * rim * 0.58;
					float sAlpha = sEdge * (0.36 + 0.42 * nz + 0.28 * rim);

					vec3 col = mix(vColor, sCol, vSphere);
					float a = mix(gauss, sAlpha, vSphere) * vAlpha * uOpacity;
					if (a < 0.015) discard;
					gl_FragColor = vec4(col, a);
				}
			`,
		});

		this.fieldShellMesh = new THREE.Mesh(this.fieldShellGeo, mat);
		this.fieldShellMesh.frustumCulled = false;
		this.fieldShellMesh.renderOrder = 18;
		this.scene.add(this.fieldShellMesh);

		this.fieldInteriorMesh = new THREE.Mesh(this.fieldInteriorGeo, mat);
		this.fieldInteriorMesh.frustumCulled = false;
		this.fieldInteriorMesh.renderOrder = 21;
		this.scene.add(this.fieldInteriorMesh);

		// Crisp architectural cutaway edge wireframe for Layer B study corner
		const ox = this.isMobile ? 0.0 : 0.65;
		const oy = this.isMobile ? -0.15 : 0.0;
		const bWireGeo = new THREE.BufferGeometry().setFromPoints([
			new THREE.Vector3(ox - 1.75, oy, -1.55), new THREE.Vector3(ox + 1.75, oy, -1.55),
			new THREE.Vector3(ox + 1.75, oy, -1.55), new THREE.Vector3(ox + 1.75, oy, 1.65),
			new THREE.Vector3(ox + 1.75, oy, 1.65),  new THREE.Vector3(ox - 1.75, oy, 1.65),
			new THREE.Vector3(ox - 1.75, oy, 1.65),  new THREE.Vector3(ox - 1.75, oy, -1.55),
			new THREE.Vector3(ox + 1.75, oy, -1.55), new THREE.Vector3(ox + 1.75, oy + 2.38, -1.55),
			new THREE.Vector3(ox - 1.75, oy, -1.55), new THREE.Vector3(ox - 1.75, oy + 2.38, -1.55),
			new THREE.Vector3(ox + 1.75, oy, 1.65),  new THREE.Vector3(ox + 1.75, oy + 2.38, 1.65),
			new THREE.Vector3(ox - 1.75, oy + 2.38, -1.55), new THREE.Vector3(ox + 1.75, oy + 2.38, -1.55),
			new THREE.Vector3(ox + 1.75, oy + 2.38, -1.55), new THREE.Vector3(ox + 1.75, oy + 2.38, 1.65),
		]);
		this.fieldWireMat = new THREE.LineBasicMaterial({ color: 0xcbd0d8, transparent: true, opacity: 0 });
		this.fieldWire = new THREE.LineSegments(bWireGeo, this.fieldWireMat);
		this.scene.add(this.fieldWire);
	}

	initLayerC() {
		const data = buildRoomData();
		this.roomTotal = data.count;
		const geo = makeBaseQuadGeo();
		geo.setAttribute("aFarPos", new THREE.InstancedBufferAttribute(data.farPos, 3));
		geo.setAttribute("aTargetPos", new THREE.InstancedBufferAttribute(data.targetPos, 3));
		geo.setAttribute("aAxisU", new THREE.InstancedBufferAttribute(data.axisU, 3));
		geo.setAttribute("aAxisV", new THREE.InstancedBufferAttribute(data.axisV, 3));
		geo.setAttribute("aFarColor", new THREE.InstancedBufferAttribute(data.farColor, 3));
		geo.setAttribute("aOptColor", new THREE.InstancedBufferAttribute(data.optColor, 3));
		geo.setAttribute("aSemColor", new THREE.InstancedBufferAttribute(data.semColor, 3));
		geo.setAttribute("aAlpha", new THREE.InstancedBufferAttribute(data.alphas, 1));
		geo.setAttribute("aSemId", new THREE.InstancedBufferAttribute(data.semId, 1));
		geo.setAttribute("aDelay", new THREE.InstancedBufferAttribute(data.delays, 1));
		geo.setAttribute("aPhase", new THREE.InstancedBufferAttribute(data.phases, 1));
		geo.instanceCount = data.count;

		this.roomUniforms = {
			uTime: { value: 0 },
			uOpacity: { value: 0 },
			uConverge: { value: 0 },
			uScanPos: { value: -2.4 },
			uScanActive: { value: 0 },
			uFocusId: { value: 0 },
		};

		const mat = new THREE.ShaderMaterial({
			uniforms: this.roomUniforms,
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			blending: THREE.NormalBlending,
			vertexShader: /* glsl */ `
				attribute vec3 aFarPos;
				attribute vec3 aTargetPos;
				attribute vec3 aAxisU;
				attribute vec3 aAxisV;
				attribute vec3 aFarColor;
				attribute vec3 aOptColor;
				attribute vec3 aSemColor;
				attribute float aAlpha;
				attribute float aSemId;
				attribute float aDelay;
				attribute float aPhase;

				uniform float uTime;
				uniform float uConverge;
				uniform float uScanPos;
				uniform float uScanActive;
				uniform float uFocusId;

				varying vec2 vUv;
				varying vec3 vColor;
				varying float vAlpha;

				void main() {
					vUv = position.xy;

					// Staggered arrival from afar: walls first -> furniture -> semantic items
					float localC = smoothstep(aDelay, aDelay + 0.48, uConverge);
					float easeC = 1.0 - pow(1.0 - localC, 3.0);

					vec3 pos = mix(aFarPos, aTargetPos, easeC);
					float flightArc = sin(easeC * 3.1415926);
					pos.y += flightArc * (1.2 + sin(aPhase) * 0.6);

					// True 3D world-space surface quad (eliminates oblique wavy ribs)
					vec4 mvLanded = modelViewMatrix * vec4(pos + position.x * aAxisU + position.y * aAxisV, 1.0);
					// Elongated 3:1 billboarded ellipsoid while in flight
					vec4 mvCenter = modelViewMatrix * vec4(pos, 1.0);
					float mag = max(length(aAxisU), length(aAxisV));
					vec2 flightDir = normalize(aTargetPos.xy - aFarPos.xy + vec2(0.001));
					vec2 flightPerp = vec2(-flightDir.y, flightDir.x);
					vec2 inFlight = flightDir * (position.x * mag * 3.1) + flightPerp * (position.y * mag * 0.95);
					vec4 mvBill = mvCenter + vec4(inFlight, 0.0, 0.0);

					vec4 mvFinal = mix(mvBill, mvLanded, easeC);
					gl_Position = projectionMatrix * mvFinal;

					// Color transitions: flight tint -> optical room -> volumetric scan -> semantic class
					vec3 col = mix(aFarColor, aOptColor, smoothstep(0.28, 0.92, easeC));
					float alpha = aAlpha * smoothstep(0.02, 0.35, localC);

					float diag = dot(aTargetPos.xz, vec2(0.68, -0.72)) + 1.65;
					float waveDist = abs(diag - uScanPos);
					float ribbon = smoothstep(0.36, 0.0, waveDist) * uScanActive;
					float scanned = smoothstep(uScanPos + 0.12, uScanPos - 0.34, diag) * uScanActive;

					bool isSem = aSemId > 0.5;
					if (isSem) {
						col = mix(col, aSemColor, scanned);
						if (aSemId < 2.5) {
							// Gentle 0.45Hz breathing pulse on HAZARD items (strictly safe, no flashing)
							float pulse = 0.92 + 0.14 * sin(uTime * 2.8 + aSemId);
							alpha = mix(alpha, min(1.0, alpha * 1.24 * pulse), scanned);
						} else {
							alpha = mix(alpha, min(1.0, alpha * 1.15), scanned);
						}
					} else {
						// Neutral architecture calmly recedes behind scan plane so semantics pop cleanly
						col = mix(col, aSemColor, scanned * 0.85);
						alpha *= mix(1.0, 0.52, scanned);
					}

					// Hover highlight from compact semantic legend
					if (uFocusId > 0.5) {
						float match = step(abs(aSemId - uFocusId), 0.25);
						alpha *= mix(0.32, 1.32, match);
						col = mix(col, col * 1.2, match * 0.4);
					}

					// Leading optical scan ribbon in luminous vermilion-amber
					vec3 scanCol = mix(vec3(1.0, 0.34, 0.12), vec3(1.0, 0.82, 0.48), smoothstep(0.36, 0.0, waveDist));
					col = mix(col, scanCol, ribbon * 0.88);
					alpha = min(1.0, alpha + ribbon * 0.38);

					vColor = col;
					vAlpha = alpha * smoothstep(0.2, 1.0, -mvCenter.z);
				}
			`,
			fragmentShader: /* glsl */ `
				uniform float uOpacity;

				varying vec2 vUv;
				varying vec3 vColor;
				varying float vAlpha;

				void main() {
					float r2 = dot(vUv, vUv);
					if (r2 > 1.0) discard;
					float g = exp(-r2 * 2.0);
					float a = g * vAlpha * uOpacity;
					if (a < 0.015) discard;
					gl_FragColor = vec4(vColor, a);
				}
			`,
		});

		this.roomGeo = geo;
		this.roomMesh = new THREE.Mesh(geo, mat);
		this.roomMesh.frustumCulled = false;
		this.roomMesh.renderOrder = 10;
		this.scene.add(this.roomMesh);

		// Subtle architectural wireframe (floor perimeter + doorway + corner edges)
		const wireGeo = new THREE.BufferGeometry().setFromPoints([
			new THREE.Vector3(-2.22, 0, -1.68), new THREE.Vector3(2.22, 0, -1.68),
			new THREE.Vector3(2.22, 0, -1.68), new THREE.Vector3(2.22, 0, 1.60),
			new THREE.Vector3(2.22, 0, 1.60), new THREE.Vector3(-2.22, 0, 1.60),
			new THREE.Vector3(-2.22, 0, 1.60), new THREE.Vector3(-2.22, 0, -1.68),
			new THREE.Vector3(-0.46, 0, 1.60), new THREE.Vector3(-0.46, 1.88, 1.60),
			new THREE.Vector3(0.60, 0, 1.60), new THREE.Vector3(0.60, 1.88, 1.60),
			new THREE.Vector3(-0.46, 1.88, 1.60), new THREE.Vector3(0.60, 1.88, 1.60),
			new THREE.Vector3(2.22, 0, -1.68), new THREE.Vector3(2.22, 2.32, -1.68),
			new THREE.Vector3(-2.22, 0, -1.68), new THREE.Vector3(-2.22, 2.32, -1.68),
		]);
		this.roomWireMat = new THREE.LineBasicMaterial({ color: 0xcbd0d8, transparent: true, opacity: 0 });
		this.roomWire = new THREE.LineSegments(wireGeo, this.roomWireMat);
		this.scene.add(this.roomWire);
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
			this.state.fieldTy = narrow ? 0.62 : 0.88;
			this.state.roomTx = narrow ? 0.0 : -1.15;
			this.state.roomTy = narrow ? 1.15 : 0.92;
			this.state.roomDist = narrow ? 9.6 : 7.85;
		}
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		this.renderer.setSize(w, h, false);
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

		// Layer A dynamic GPU sparsification: 10,000 -> ~550 live instances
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
		this.planeUniforms.uGapOpen.value = st.planeGapOpen;
		this.planeUniforms.uParallax.value.set(this.pointer.sx * idleAmp, this.pointer.sy * idleAmp);

		// Layer B dynamic GPU precision ramp across shell (800->count) + interior (600->count)
		const prec = clamp(st.fieldPrecision, 0, 1);
		const shellInstances = clamp(
			Math.floor(800 + (this.fieldShellTotal - 800) * prec),
			Math.min(800, this.fieldShellTotal),
			this.fieldShellTotal,
		);
		const interiorInstances = clamp(
			Math.floor(600 + (this.fieldInteriorTotal - 600) * prec),
			Math.min(600, this.fieldInteriorTotal),
			this.fieldInteriorTotal,
		);
		const fieldInstances = shellInstances + interiorInstances;
		this.fieldShellGeo.instanceCount = shellInstances;
		this.fieldInteriorGeo.instanceCount = interiorInstances;
		const showField = st.fieldOpacity > 0.008;
		this.fieldShellMesh.visible = showField;
		this.fieldInteriorMesh.visible = showField;
		this.fieldWire.visible = st.fieldMorph > 0.55 && st.fieldOpacity > 0.02;
		this.fieldWireMat.opacity = clamp((st.fieldMorph - 0.55) / 0.45, 0, 1) * 0.28 * st.fieldOpacity;
		this.fieldUniforms.uTime.value = this.elapsed;
		this.fieldUniforms.uOpacity.value = st.fieldOpacity;
		this.fieldUniforms.uPrecision.value = st.fieldPrecision;
		this.fieldUniforms.uMorph.value = st.fieldMorph;
		this.fieldUniforms.uSphereMix.value = st.fieldSphereMix;

		// Layer C room assembly + volumetric scan + semantic classification
		this.roomMesh.visible = st.roomOpacity > 0.008;
		this.roomWire.visible = st.roomWireOpacity > 0.008 && st.roomOpacity > 0.02;
		this.roomUniforms.uTime.value = this.elapsed;
		this.roomUniforms.uOpacity.value = st.roomOpacity;
		this.roomUniforms.uConverge.value = st.roomConverge;
		this.roomUniforms.uScanPos.value = st.roomScanPos;
		this.roomUniforms.uScanActive.value = st.roomScanActive;
		this.roomUniforms.uFocusId.value = st.roomFocusId;
		this.roomWireMat.opacity = st.roomWireOpacity * st.roomOpacity;

		// Smooth camera blend across Act I (plane) -> Act II (field) -> Act III (room)
		const ax = this.pointer.sx * 0.14 * idleAmp;
		const ay = this.pointer.sy * 0.08 * idleAmp;
		const posA = new THREE.Vector3(ax, ay, st.planeCamZ);
		const tgtA = new THREE.Vector3(0, 0, 0);

		const idleB = Math.sin(this.elapsed * 0.34) * 0.045 * idleAmp;
		const yawB = st.fieldYaw + idleB + this.pointer.sx * 0.09 * idleAmp;
		const pitB = clamp(st.fieldPitch + this.pointer.sy * 0.05 * idleAmp, 0.08, 1.05);
		const cosB = Math.cos(pitB);
		const posB = new THREE.Vector3(
			st.fieldTx + st.fieldDist * cosB * Math.sin(yawB),
			st.fieldTy + st.fieldDist * Math.sin(pitB),
			st.fieldTz + st.fieldDist * cosB * Math.cos(yawB),
		);
		const tgtB = new THREE.Vector3(st.fieldTx, st.fieldTy, st.fieldTz);

		const yawC = st.roomYaw;
		const pitC = clamp(st.roomPitch, 0.08, 1.12);
		const cosC = Math.cos(pitC);
		const posC = new THREE.Vector3(
			st.roomTx + st.roomDist * cosC * Math.sin(yawC),
			st.roomTy + st.roomDist * Math.sin(pitC),
			st.roomTz + st.roomDist * cosC * Math.cos(yawC),
		);
		const tgtC = new THREE.Vector3(st.roomTx, st.roomTy, st.roomTz);

		const ab = clamp(st.camBlendAB, 0, 1);
		const bc = clamp(st.camBlendBC, 0, 1);
		const posAB = posA.lerp(posB, ab);
		const tgtAB = tgtA.lerp(tgtB, ab);
		this.camera.position.copy(posAB.lerp(posC, bc));
		this.camera.lookAt(tgtAB.lerp(tgtC, bc));

		this.activePlaneCount = planeInstances;
		this.activeFieldCount = fieldInstances;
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
		if (this.renderer) this.renderer.dispose();
	}
}
