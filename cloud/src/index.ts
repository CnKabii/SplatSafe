import { env } from "cloudflare:workers";

interface JobRow {
	id: string;
	kind: string;
	scene_name: string;
	status: string;
	progress: number;
	message: string | null;
	modal_call_id: string | null;
	result_json: string | null;
	error: string | null;
	created_at: string;
	updated_at: string;
}

interface CallbackPayload {
	job_id?: string;
	status?: string;
	progress?: number;
	message?: string;
	result?: unknown;
	error?: string;
}

interface ModalDispatchResponse {
	accepted?: boolean;
	modal_call_id?: string;
	gpu_target?: string;
	gpu_enabled?: boolean;
	detail?: unknown;
}

const ALLOWED_STATUSES = new Set([
	"queued",
	"dispatched",
	"running",
	"completed",
	"failed",
]);

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
		},
	});
}

function logEvent(
	level: "log" | "warn" | "error",
	event: string,
	details: Record<string, unknown>,
): void {
	console[level](
		JSON.stringify({
			event,
			ts: new Date().toISOString(),
			...details,
		}),
	);
}

function formatJob(row: JobRow) {
	let result: unknown = null;
	if (row.result_json) {
		try {
			result = JSON.parse(row.result_json) as unknown;
		} catch {
			result = null;
		}
	}
	return {
		id: row.id,
		kind: row.kind,
		scene_name: row.scene_name,
		status: row.status,
		progress: row.progress,
		message: row.message,
		modal_call_id: row.modal_call_id,
		result,
		error: row.error,
		created_at: row.created_at,
		updated_at: row.updated_at,
	};
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
	if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
		return null;
	}
	const buf = new ArrayBuffer(hex.length / 2);
	const out = new Uint8Array(buf);
	for (let i = 0; i < out.length; i++) {
		out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return out;
}

async function verifySignature(
	rawBody: ArrayBuffer,
	headerValue: string | null,
	secret: string,
): Promise<boolean> {
	if (!headerValue || !headerValue.startsWith("sha256=") || !secret) {
		return false;
	}
	const sigBytes = hexToBytes(headerValue.slice("sha256=".length).trim());
	if (!sigBytes) {
		return false;
	}
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		enc.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["verify"],
	);
	return crypto.subtle.verify("HMAC", key, sigBytes, rawBody);
}

function getModalBaseUrl(): string {
	return (env.MODAL_API_URL || "").trim().replace(/\/+$/, "");
}

function isModalConfigured(): boolean {
	return Boolean(
		getModalBaseUrl() && env.MODAL_TRIGGER_TOKEN && env.CALLBACK_SECRET,
	);
}

async function handleHealth(): Promise<Response> {
	let d1Status = "error";
	try {
		const row = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
		d1Status = row?.ok === 1 ? "ok" : "error";
	} catch (err) {
		logEvent("error", "health_d1_error", {
			error: err instanceof Error ? err.message : String(err),
		});
	}

	return jsonResponse({
		ok: d1Status === "ok",
		service: "splatsafe-smoke",
		d1: d1Status,
		modal_configured: isModalConfigured(),
		r2_configured: false,
		timestamp: new Date().toISOString(),
	});
}

async function handleModalHealth(): Promise<Response> {
	const base = getModalBaseUrl();
	if (!base) {
		return jsonResponse({ error: "MODAL_API_URL 尚未配置" }, 503);
	}
	try {
		const res = await fetch(`${base}/health`, {
			signal: AbortSignal.timeout(15_000),
		});
		const text = await res.text();
		let parsed: unknown = text;
		try {
			parsed = JSON.parse(text) as unknown;
		} catch {
			// keep plain text
		}
		if (!res.ok) {
			return jsonResponse(
				{ error: `Modal 返回 HTTP ${res.status}`, modal: parsed },
				502,
			);
		}
		return jsonResponse({ ok: true, modal: parsed });
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		logEvent("error", "modal_health_error", { error: message });
		return jsonResponse({ error: `连接 Modal 失败：${message}` }, 502);
	}
}

async function handleListJobs(): Promise<Response> {
	const rows = await env.DB.prepare(
		"SELECT * FROM jobs ORDER BY created_at DESC LIMIT 20",
	).all<JobRow>();
	return jsonResponse({
		jobs: rows.results.map((r) => formatJob(r)),
	});
}

async function handleGetJob(id: string): Promise<Response> {
	const row = await env.DB.prepare("SELECT * FROM jobs WHERE id = ?")
		.bind(id)
		.first<JobRow>();
	if (!row) {
		return jsonResponse({ error: "任务不存在" }, 404);
	}
	return jsonResponse({ job: formatJob(row) });
}

async function handleCreateJob(request: Request, url: URL): Promise<Response> {
	const base = getModalBaseUrl();
	if (!isModalConfigured()) {
		return jsonResponse(
			{ error: "Modal 环境变量未配置完成（MODAL_API_URL / TOKEN / SECRET）" },
			503,
		);
	}

	let sceneName = "smoke-test";
	try {
		const body = (await request.json()) as { scene_name?: unknown };
		if (typeof body.scene_name === "string" && body.scene_name.trim()) {
			sceneName = body.scene_name.trim().slice(0, 64);
		}
	} catch {
		// Allow empty body with default scene_name
	}

	const id = crypto.randomUUID();
	const now = new Date().toISOString();
	const kind = "smoke_probe";

	await env.DB.prepare(
		`INSERT INTO jobs (id, kind, scene_name, status, progress, message, created_at, updated_at)
		 VALUES (?, ?, ?, 'queued', 10, '任务已写入 D1，正在派发到 Modal…', ?, ?)`,
	)
		.bind(id, kind, sceneName, now, now)
		.run();

	const callbackUrl = `${url.origin}/api/jobs/${id}/callback`;
	logEvent("log", "job_created", { id, sceneName, callbackUrl });

	try {
		const dispatchRes = await fetch(`${base}/dispatch`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${env.MODAL_TRIGGER_TOKEN}`,
			},
			body: JSON.stringify({
				job_id: id,
				scene_name: sceneName,
				callback_url: callbackUrl,
			}),
			signal: AbortSignal.timeout(25_000),
		});

		const dispatchText = await dispatchRes.text();
		let dispatchJson: ModalDispatchResponse = {};
		try {
			dispatchJson = JSON.parse(dispatchText) as ModalDispatchResponse;
		} catch {
			dispatchJson = { detail: dispatchText.slice(0, 300) };
		}

		if (!dispatchRes.ok) {
			const detail = dispatchJson.detail;
			const errText =
				typeof detail === "string"
					? detail
					: detail !== undefined
						? JSON.stringify(detail).slice(0, 500)
						: `Modal dispatch 返回 HTTP ${dispatchRes.status}`;
			const failTs = new Date().toISOString();
			await env.DB.prepare(
				`UPDATE jobs SET status = 'failed', progress = 100, message = '派发 Modal 失败', error = ?, updated_at = ? WHERE id = ?`,
			)
				.bind(errText, failTs, id)
				.run();
			logEvent("warn", "job_dispatch_failed", {
				id,
				status: dispatchRes.status,
				errText,
			});
			return jsonResponse({ error: errText, job_id: id }, 502);
		}

		const callId =
			typeof dispatchJson.modal_call_id === "string"
				? dispatchJson.modal_call_id
				: null;
		const updatedAt = new Date().toISOString();
		const targetLabel = dispatchJson.gpu_enabled
			? dispatchJson.gpu_target || "GPU"
			: "CPU 冒烟模式";

		await env.DB.prepare(
			`UPDATE jobs
			 SET status = 'dispatched',
			     progress = 20,
			     message = ?,
			     modal_call_id = ?,
			     updated_at = ?
			 WHERE id = ?`,
		)
			.bind(
				`已派发到 Modal（${targetLabel}），等待异步回调…`,
				callId,
				updatedAt,
				id,
			)
			.run();

		const saved = await env.DB.prepare("SELECT * FROM jobs WHERE id = ?")
			.bind(id)
			.first<JobRow>();
		logEvent("log", "job_dispatched", { id, callId, targetLabel });
		return jsonResponse({ job: saved ? formatJob(saved) : { id } }, 202);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		const failTs = new Date().toISOString();
		await env.DB.prepare(
			`UPDATE jobs SET status = 'failed', progress = 100, message = '调用 Modal 异常', error = ?, updated_at = ? WHERE id = ?`,
		)
			.bind(message, failTs, id)
			.run();
		logEvent("error", "job_dispatch_error", { id, error: message });
		return jsonResponse({ error: message, job_id: id }, 502);
	}
}

async function handleCallback(request: Request, id: string): Promise<Response> {
	const rawBody = await request.arrayBuffer();
	const sigHeader = request.headers.get("X-SplatSafe-Signature");
	const valid = await verifySignature(rawBody, sigHeader, env.CALLBACK_SECRET);
	if (!valid) {
		logEvent("warn", "callback_invalid_signature", { id });
		return jsonResponse({ error: "Invalid signature" }, 401);
	}

	let payload: CallbackPayload;
	try {
		payload = JSON.parse(
			new TextDecoder().decode(rawBody),
		) as CallbackPayload;
	} catch {
		return jsonResponse({ error: "Invalid JSON body" }, 400);
	}

	const existing = await env.DB.prepare("SELECT id FROM jobs WHERE id = ?")
		.bind(id)
		.first<{ id: string }>();
	if (!existing) {
		return jsonResponse({ error: "Job not found" }, 404);
	}

	const nextStatus =
		typeof payload.status === "string" && ALLOWED_STATUSES.has(payload.status)
			? payload.status
			: "running";
	const progress =
		typeof payload.progress === "number"
			? Math.max(0, Math.min(100, Math.round(payload.progress)))
			: 50;
	const message =
		typeof payload.message === "string" ? payload.message.slice(0, 500) : null;
	const error =
		typeof payload.error === "string" ? payload.error.slice(0, 1000) : null;
	const resultJson =
		payload.result !== undefined ? JSON.stringify(payload.result) : null;
	const updatedAt = new Date().toISOString();

	await env.DB.prepare(
		`UPDATE jobs
		 SET status = ?,
		     progress = ?,
		     message = COALESCE(?, message),
		     result_json = COALESCE(?, result_json),
		     error = ?,
		     updated_at = ?
		 WHERE id = ?`,
	)
		.bind(nextStatus, progress, message, resultJson, error, updatedAt, id)
		.run();

	logEvent("log", "job_callback_applied", {
		id,
		status: nextStatus,
		progress,
	});
	return jsonResponse({ ok: true, id, status: nextStatus });
}

export default {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const { pathname } = url;
		const method = request.method.toUpperCase();

		try {
			if (pathname === "/api/health" && method === "GET") {
				return await handleHealth();
			}
			if (pathname === "/api/modal-health" && method === "GET") {
				return await handleModalHealth();
			}
			if (pathname === "/api/jobs" && method === "GET") {
				return await handleListJobs();
			}
			if (pathname === "/api/jobs" && method === "POST") {
				return await handleCreateJob(request, url);
			}

			const callbackMatch = /^\/api\/jobs\/([^/]+)\/callback$/.exec(pathname);
			if (callbackMatch && method === "POST") {
				return await handleCallback(request, decodeURIComponent(callbackMatch[1]));
			}

			const jobMatch = /^\/api\/jobs\/([^/]+)$/.exec(pathname);
			if (jobMatch && method === "GET") {
				return await handleGetJob(decodeURIComponent(jobMatch[1]));
			}

			if (pathname.startsWith("/api/")) {
				return jsonResponse({ error: "API route not found" }, 404);
			}

			return env.ASSETS.fetch(request);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			logEvent("error", "unhandled_fetch_error", {
				method,
				pathname,
				error: message,
			});
			return jsonResponse({ error: "Internal Server Error" }, 500);
		}
	},
} satisfies ExportedHandler;
