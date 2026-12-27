/**
 * Dedicated WebGL2 EWA 3D Gaussian Splatting viewer for workspace.html.
 * Reuses the exact EWA 3D->2D covariance projection & 16-bit counting depth
 * sort from splat-engine.js, plus smooth orbit/zoom/pinch controls, camera
 * preset flying, LOD hot-swapping, structural wireframe grid, and 3D->2D
 * marker projection.
 */

import * as THREE from "../vendor/three.module.min.js";
import { loadSplatBinary } from "../showcase/scenes.js?v=14";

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

function createSorter(maxCount) {
	const BUCKETS = 65536;
	const counts = new Uint32Array(BUCKETS);
	const depths = new Float32Array(maxCount);
	const sorted = new Float32Array(maxCount);
	return {
		sorted,
		sort(positions, activeCount, camPos, camFwd) {
			const fx = camFwd.x, fy = camFwd.y, fz = camFwd.z;
			const cx = camPos.x, cy = camPos.y, cz = camPos.z;
			let dMin = Infinity;
			let dMax = -Infinity;
			for (let i = 0; i < activeCount; i++) {
				const k = i * 3;
				const d = (positions[k] - cx) * fx + (positions[k + 1] - cy) * fy + (positions[k + 2] - cz) * fz;
				depths[i] = d;
				if (d < dMin) dMin = d;
				if (d > dMax) dMax = d;
			}
			const span = dMax - dMin;
			if (!(span > 1e-5)) {
				for (let i = 0; i < activeCount; i++) sorted[i] = i;
				return sorted;
			}
			const inv = (BUCKETS - 1) / span;
			counts.fill(0);
			for (let i = 0; i < activeCount; i++) {
				const b = Math.min(BUCKETS - 1, Math.max(0, Math.floor((dMax - depths[i]) * inv)));
				counts[b]++;
			}
			let sum = 0;
			for (let b = 0; b < BUCKETS; b++) {
				const c = counts[b];
				counts[b] = sum;
				sum += c;
			}
			for (let i = 0; i < activeCount; i++) {
				const b = Math.min(BUCKETS - 1, Math.max(0, Math.floor((dMax - depths[i]) * inv)));
				sorted[counts[b]++] = i;
			}
			return sorted;
		},
	};
}

function ewaProjectionGlsl() {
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
			float a = cov2d[0][0] + 0.3;
			float b = cov2d[0][1];
			float d = cov2d[1][1] + 0.3;
			float mid = 0.5 * (a + d);
			float rad = sqrt(max(0.1, (a - d) * (a - d) * 0.25 + b * b));
			float l1 = max(0.1, mid + rad);
			float l2 = max(0.1, mid - rad);
			vec2 majDir = abs(b) > 1e-4 ? normalize(vec2(b, l1 - a)) : (a >= d ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
			vec2 minDir = vec2(-majDir.y, majDir.x);
			float s1 = min(220.0, sqrt(8.0 * l1));
			float s2 = min(220.0, sqrt(8.0 * l2));
			vec2 pxOffset = majDir * (quadCorner.x * s1) + minDir * (quadCorner.y * s2);
			clipPos = projectionMatrix * mvCenter;
			clipPos.xy += (pxOffset * 2.0 / uViewport) * clipPos.w;
			gaussUv = quadCorner * 2.0;
		}
	`;
}

export class WorkspaceSplatViewer {
	constructor(canvas, { onFrame = null, isMobile = false } = {}) {
		this.canvas = canvas;
		this.onFrame = onFrame;
		this.isMobile = isMobile;
		this.useWebGL = true;
		this.rafId = 0;
		this.loadSeq = 0;
		this.disposed = false;
		this.elapsed = 0;
		this.lastNow = performance.now();

		this.layer = null;
		this.mesh = null;
		this.uniforms = null;
		this.wireGroup = null;
		this.mode = "room";

		this.camCur = { yaw: -0.58, pitch: 0.35, dist: 6.4, tx: 0.2, ty: 0.78, tz: -0.05 };
		this.camTgt = { ...this.camCur };
		this.semanticMix = 0.0;
		this.semanticMixTarget = 0.0;
		this.focusId = 0;
		this.focusIdTarget = 0;

		this._tmpVec = new THREE.Vector3();
		this._camFwd = new THREE.Vector3();
		this._lastSortDir = new THREE.Vector3(0, 0, -1);
		this._lastSortMs = 0;
		this._pointers = new Map();
		this._lastPinchDist = 0;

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
			console.warn("WebGL unavailable:", err);
			this.useWebGL = false;
			return;
		}

		this.scene = new THREE.Scene();
		this.camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.08, 90);
		this._initShell();
		this._bindEvents();
		this._applyCamera();
		this._tick(performance.now());
	}

	_initShell() {
		const geo = makeBaseQuadGeo();
		const idxAttr = new THREE.InstancedBufferAttribute(new Float32Array([0]), 1);
		idxAttr.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute("aSplatIndex", idxAttr);
		geo.instanceCount = 0;

		const pr = this.renderer.getPixelRatio();
		this.uniforms = {
			uTexPosMeta: { value: makeDataTexFloat(new Float32Array(4), 1, 1) },
			uTexCovA: { value: makeDataTexFloat(new Float32Array(4), 1, 1) },
			uTexCovB: { value: makeDataTexFloat(new Float32Array(4), 1, 1) },
			uTexColor: { value: makeDataTexU8(new Uint8Array(4), 1, 1) },
			uTexAltCol: { value: makeDataTexU8(new Uint8Array(4), 1, 1) },
			uTexWidth: { value: 1 },
			uViewport: { value: new THREE.Vector2(window.innerWidth * pr, window.innerHeight * pr) },
			uTime: { value: 0 },
			uSemanticMix: { value: 0 },
			uFocusId: { value: 0 },
			uScaleMul: { value: 1.42 },
		};

		const mat = new THREE.ShaderMaterial({
			glslVersion: THREE.GLSL3,
			uniforms: this.uniforms,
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
				uniform sampler2D uTexAltCol;
				uniform float uTexWidth;
				uniform vec2 uViewport;
				uniform float uTime;
				uniform float uSemanticMix;
				uniform float uFocusId;
				uniform float uScaleMul;

				out vec2 vUv;
				out vec3 vColor;
				out float vAlpha;

				${ewaProjectionGlsl()}

				void main() {
					int idx = int(aSplatIndex + 0.5);
					int w = int(uTexWidth + 0.5);
					ivec2 tc = ivec2(idx % w, idx / w);

					vec4 pm = texelFetch(uTexPosMeta, tc, 0);
					vec4 ca = texelFetch(uTexCovA, tc, 0);
					vec4 cb = texelFetch(uTexCovB, tc, 0);
					vec4 colA = texelFetch(uTexColor, tc, 0);
					vec4 sCol = texelFetch(uTexAltCol, tc, 0);

					vec4 ewaClip;
					vec4 mvCenter;
					vec2 gaussUv;
					projectEwaQuad(
						pm.xyz,
						vec3(ca.x, ca.w, cb.y),
						vec3(ca.y, ca.z, cb.x),
						uScaleMul,
						position.xy,
						ewaClip,
						mvCenter,
						gaussUv
					);

					if (mvCenter.z > -0.22) {
						gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
						vUv = vec2(0.0);
						vColor = vec3(0.0);
						vAlpha = 0.0;
						return;
					}

					float semId = pm.w;
					vec3 col = colA.rgb;
					float alpha = colA.a;

					if (uSemanticMix > 0.01) {
						bool isSem = semId > 0.5;
						if (isSem) {
							col = mix(col, sCol.rgb, uSemanticMix);
							if (semId < 2.5) {
								float pulse = 0.96 + 0.10 * sin(uTime * 2.6 + semId);
								alpha = mix(alpha, min(1.0, alpha * 1.18 * pulse), uSemanticMix);
							} else {
								alpha = mix(alpha, min(1.0, alpha * 1.10), uSemanticMix);
							}
						} else {
							col = mix(col, sCol.rgb, uSemanticMix * 0.72);
							alpha *= mix(1.0, 0.78, uSemanticMix);
						}

						if (uFocusId > 0.5) {
							float match = step(abs(semId - uFocusId), 0.25);
							alpha *= mix(0.52, 1.25, match);
							col = mix(col, col * 1.16, match * 0.35);
						}
					}

					gl_Position = ewaClip;
					vUv = gaussUv;
					vColor = col;
					vAlpha = alpha * smoothstep(0.18, 0.72, -mvCenter.z);
				}
			`,
			fragmentShader: /* glsl */ `
				precision highp float;
				in vec2 vUv;
				in vec3 vColor;
				in float vAlpha;
				out vec4 fragColor;
				void main() {
					float r2 = dot(vUv, vUv);
					if (r2 > 4.0) discard;
					float gauss = exp(-r2 * 1.15);
					float a = clamp(gauss * vAlpha, 0.0, 1.0);
					if (a < 0.008) discard;
					fragColor = vec4(vColor * a, a);
				}
			`,
		});

		this.mesh = new THREE.Mesh(geo, mat);
		this.mesh.frustumCulled = false;
		this.scene.add(this.mesh);
		this._dummyTex = [
			this.uniforms.uTexPosMeta.value,
			this.uniforms.uTexCovA.value,
			this.uniforms.uTexCovB.value,
			this.uniforms.uTexColor.value,
			this.uniforms.uTexAltCol.value,
		];
	}

	_disposeCurrentLayer() {
		if (this.layer) {
			this.layer.geo.dispose();
			for (const tex of this.layer.textures) tex.dispose();
			this.layer = null;
		} else if (this._dummyTex) {
			this.mesh.geometry.dispose();
			for (const tex of this._dummyTex) tex.dispose();
			this._dummyTex = null;
		}
	}

	_rebuildWireframe(bboxCenter, bboxHalf) {
		if (this.wireGroup) {
			this.scene.remove(this.wireGroup);
			this.wireGroup.traverse((obj) => {
				if (obj.geometry) obj.geometry.dispose();
				if (obj.material) obj.material.dispose();
			});
		}
		const group = new THREE.Group();
		const sizeX = Math.max(2, (bboxHalf?.[0] || 2) * 2);
		const sizeY = Math.max(1.5, (bboxHalf?.[1] || 1.2) * 2);
		const sizeZ = Math.max(2, (bboxHalf?.[2] || 2) * 2);
		const cx = bboxCenter?.[0] || 0;
		const cy = bboxCenter?.[1] || 0.8;
		const cz = bboxCenter?.[2] || 0;

		const grid = new THREE.GridHelper(Math.max(sizeX, sizeZ) * 1.4, 14, 0x7dd3fc, 0x323644);
		grid.position.set(cx, cy - sizeY * 0.5, cz);
		if (Array.isArray(grid.material)) {
			grid.material.forEach((m) => { m.transparent = true; m.opacity = 0.28; });
		} else {
			grid.material.transparent = true;
			grid.material.opacity = 0.28;
		}
		group.add(grid);

		const boxGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(sizeX, sizeY, sizeZ));
		const boxLine = new THREE.LineSegments(
			boxGeo,
			new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.34 }),
		);
		boxLine.position.set(cx, cy, cz);
		group.add(boxLine);

		group.visible = this._wireVisible === true;
		this.wireGroup = group;
		this.scene.add(group);
	}

	async loadScene(url, { mode = "room", scaleMul = 1.42, onProgress = null } = {}) {
		if (!this.useWebGL) return;
		const seq = ++this.loadSeq;
		this.mode = mode;

		const data = await loadSplatBinary(url, {
			mode,
			isMobile: this.isMobile,
			onProgress,
		});
		if (this.disposed || seq !== this.loadSeq) return;

		this._disposeCurrentLayer();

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
		const texAltCol = makeDataTexU8(data.altColor, data.texWidth, data.texHeight);

		this.uniforms.uTexPosMeta.value = texPosMeta;
		this.uniforms.uTexCovA.value = texCovA;
		this.uniforms.uTexCovB.value = texCovB;
		this.uniforms.uTexColor.value = texColor;
		this.uniforms.uTexAltCol.value = texAltCol;
		this.uniforms.uTexWidth.value = data.texWidth;
		this.uniforms.uScaleMul.value = scaleMul;
		this.mesh.geometry = geo;

		this.layer = {
			data,
			geo,
			indexAttr,
			textures: [texPosMeta, texCovA, texCovB, texColor, texAltCol],
			sorter: createSorter(data.count),
		};

		this._rebuildWireframe(data.bboxCenter, data.bboxHalf);
		this._sortNow(true);
		return data;
	}

	setSemanticEnabled(enabled) {
		this.semanticMixTarget = this.mode === "room" && enabled ? 1.0 : 0.0;
	}

	setWireframeVisible(visible) {
		this._wireVisible = Boolean(visible);
		if (this.wireGroup) this.wireGroup.visible = this._wireVisible;
	}

	setFocusId(id) {
		this.focusIdTarget = Number(id) || 0;
	}

	flyToPreset(preset, immediate = false) {
		if (!preset) return;
		const isPortraitMobile = typeof window !== "undefined" && window.innerWidth < 768 && window.innerHeight > window.innerWidth;
		const [rawTx, rawTy, rawTz] = preset.target || [0, 0.7, 0];
		const tx = isPortraitMobile ? rawTx - 0.1 : rawTx;
		const ty = isPortraitMobile ? rawTy - 0.25 : rawTy;
		const dist = clamp((preset.dist ?? 6.2) * (isPortraitMobile ? 1.52 : 1), 1.4, 16);
		this.camTgt = {
			yaw: preset.yaw ?? -0.58,
			pitch: clamp(preset.pitch ?? 0.34, -0.35, 1.38),
			dist,
			tx,
			ty,
			tz: rawTz,
		};
		if (immediate) {
			this.camCur = { ...this.camTgt };
			this._applyCamera();
			this._sortNow(true);
		}
	}

	focusPoint(pos, dist = 3.2) {
		if (!Array.isArray(pos)) return;
		this.camTgt.tx = pos[0];
		this.camTgt.ty = pos[1];
		this.camTgt.tz = pos[2];
		this.camTgt.dist = clamp(dist, 1.6, 8.5);
	}

	projectWorldPoints(items) {
		if (!this.useWebGL || !Array.isArray(items)) return [];
		const w = window.innerWidth;
		const h = window.innerHeight;
		return items.map((item) => {
			this._tmpVec.set(item.pos[0], item.pos[1], item.pos[2]).project(this.camera);
			const visible = this._tmpVec.z >= -1 && this._tmpVec.z <= 1;
			return {
				id: item.id,
				x: (this._tmpVec.x * 0.5 + 0.5) * w,
				y: (-this._tmpVec.y * 0.5 + 0.5) * h,
				visible,
			};
		});
	}

	_applyCamera() {
		const { yaw, pitch, dist, tx, ty, tz } = this.camCur;
		const cosP = Math.cos(pitch);
		const cx = tx + Math.sin(yaw) * cosP * dist;
		const cy = ty + Math.sin(pitch) * dist;
		const cz = tz + Math.cos(yaw) * cosP * dist;
		this.camera.position.set(cx, cy, cz);
		this.camera.lookAt(tx, ty, tz);
		this.camera.updateMatrixWorld(true);
		this.camera.getWorldDirection(this._camFwd);
	}

	_sortNow(force = false) {
		if (!this.layer) return;
		const now = performance.now();
		if (!force && now - this._lastSortMs < 36) return;
		if (!force && this._camFwd.dot(this._lastSortDir) > 0.9994) return;
		const sorted = this.layer.sorter.sort(
			this.layer.data.positions,
			this.layer.data.count,
			this.camera.position,
			this._camFwd,
		);
		this.layer.indexAttr.array.set(sorted);
		this.layer.indexAttr.needsUpdate = true;
		this._lastSortDir.copy(this._camFwd);
		this._lastSortMs = now;
	}

	_tick(now) {
		if (this.disposed) return;
		const dt = Math.min(0.05, (now - this.lastNow) / 1000);
		this.lastNow = now;
		this.elapsed += dt;

		const k = 1 - Math.exp(-dt * 8.5);
		this.camCur.yaw += (this.camTgt.yaw - this.camCur.yaw) * k;
		this.camCur.pitch += (this.camTgt.pitch - this.camCur.pitch) * k;
		this.camCur.dist += (this.camTgt.dist - this.camCur.dist) * k;
		this.camCur.tx += (this.camTgt.tx - this.camCur.tx) * k;
		this.camCur.ty += (this.camTgt.ty - this.camCur.ty) * k;
		this.camCur.tz += (this.camTgt.tz - this.camCur.tz) * k;

		const effSemTarget = this.mode === "room" ? this.semanticMixTarget : 0;
		this.semanticMix += (effSemTarget - this.semanticMix) * (1 - Math.exp(-dt * 7));
		this.focusId += (this.focusIdTarget - this.focusId) * (1 - Math.exp(-dt * 8));

		this._applyCamera();
		this.uniforms.uTime.value = this.elapsed;
		this.uniforms.uSemanticMix.value = this.semanticMix;
		this.uniforms.uFocusId.value = this.focusId;

		this._sortNow(false);
		this.renderer.render(this.scene, this.camera);
		if (this.onFrame) this.onFrame();

		this.rafId = requestAnimationFrame((n) => this._tick(n));
	}

	_bindEvents() {
		this._onResize = () => {
			if (!this.useWebGL) return;
			const w = window.innerWidth;
			const h = window.innerHeight;
			const pr = Math.min(window.devicePixelRatio || 1, 2);
			this.camera.aspect = w / h;
			this.camera.updateProjectionMatrix();
			this.renderer.setPixelRatio(pr);
			this.renderer.setSize(w, h, false);
			this.uniforms.uViewport.value.set(w * pr, h * pr);
		};

		this._onPointerDown = (e) => {
			this.canvas.setPointerCapture(e.pointerId);
			this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			if (this._pointers.size === 2) {
				const pts = [...this._pointers.values()];
				this._lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
			}
		};

		this._onPointerMove = (e) => {
			const prev = this._pointers.get(e.pointerId);
			if (!prev) return;
			const dx = e.clientX - prev.x;
			const dy = e.clientY - prev.y;
			this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

			if (this._pointers.size === 1) {
				this.camTgt.yaw -= dx * 0.0065;
				this.camTgt.pitch = clamp(this.camTgt.pitch + dy * 0.0055, -0.35, 1.38);
			} else if (this._pointers.size === 2) {
				const pts = [...this._pointers.values()];
				const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
				if (this._lastPinchDist > 0) {
					const ratio = this._lastPinchDist / Math.max(10, d);
					this.camTgt.dist = clamp(this.camTgt.dist * ratio, 1.4, 16);
				}
				this._lastPinchDist = d;
			}
		};

		this._onPointerUp = (e) => {
			this._pointers.delete(e.pointerId);
			if (this._pointers.size < 2) this._lastPinchDist = 0;
		};

		this._onWheel = (e) => {
			e.preventDefault();
			const factor = e.deltaY > 0 ? 1.09 : 0.92;
			this.camTgt.dist = clamp(this.camTgt.dist * factor, 1.4, 16);
		};

		window.addEventListener("resize", this._onResize);
		this.canvas.addEventListener("pointerdown", this._onPointerDown);
		this.canvas.addEventListener("pointermove", this._onPointerMove);
		this.canvas.addEventListener("pointerup", this._onPointerUp);
		this.canvas.addEventListener("pointercancel", this._onPointerUp);
		this.canvas.addEventListener("wheel", this._onWheel, { passive: false });
	}

	dispose() {
		this.disposed = true;
		cancelAnimationFrame(this.rafId);
		window.removeEventListener("resize", this._onResize);
		this.canvas.removeEventListener("pointerdown", this._onPointerDown);
		this.canvas.removeEventListener("pointermove", this._onPointerMove);
		this.canvas.removeEventListener("pointerup", this._onPointerUp);
		this.canvas.removeEventListener("pointercancel", this._onPointerUp);
		this.canvas.removeEventListener("wheel", this._onWheel);
		this._disposeCurrentLayer();
		if (this.mesh) this.mesh.material.dispose();
		if (this.renderer) this.renderer.dispose();
	}
}
