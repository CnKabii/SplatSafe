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

interface TurnstileVerifyResponse {
	success?: boolean;
	action?: string;
	hostname?: string;
	"error-codes"?: string[];
}

const ALLOWED_STATUSES = new Set([
	"queued",
	"dispatched",
	"running",
	"completed",
	"failed",
]);

// Hard free-tier guardrails (strictly <= 50% of R2 monthly free tier):
// R2 Free Tier: 10 GB-month storage, 1M Class A/month, 10M Class B/month, Free egress & deletes.
const R2_MAX_STORAGE_BYTES = 5 * 1024 * 1024 * 1024; // 5 GiB hard cap
const R2_MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MiB single upload cap
const R2_MAX_CLASS_A_PER_MONTH = 200_000; // 20% of 1M free Class A ops
const R2_MAX_CLASS_B_PER_MONTH = 2_000_000; // 20% of 10M free Class B ops
const R2_KEY_PATTERN = /^(smoke|uploads|scenes)\/[a-zA-Z0-9._/-]+$/;
const TURNSTILE_SITEVERIFY_URL =
	"https://challenges.cloudflare.com/turnstile/v0/siteverify";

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

function getClientIp(request: Request): string {
	return request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
}

async function checkRateLimit(
	limiter: RateLimit,
	key: string,
	label: string,
): Promise<Response | null> {
	const { success } = await limiter.limit({ key });
	if (!success) {
		logEvent("warn", "rate_limit_exceeded", { label });
		return jsonResponse(
			{ error: "请求过于频繁，请稍后再试（已触发频率限制）" },
			429,
		);
	}
	return null;
}

async function verifyTurnstile(
	request: Request,
	token: unknown,
	expectedAction: string,
): Promise<Response | null> {
	const expectedHostnames = new Set(
		(env.TURNSTILE_HOSTNAMES || "")
			.split(",")
			.map((h) => h.trim())
			.filter(Boolean),
	);

	if (
		typeof token !== "string" ||
		token.length === 0 ||
		token.length > 2048 ||
		!env.TURNSTILE_SECRET ||
		expectedHostnames.size === 0
	) {
		logEvent("warn", "turnstile_rejected_precheck", {
			action: expectedAction,
			hasToken: typeof token === "string" && token.length > 0,
			hasSecret: Boolean(env.TURNSTILE_SECRET),
			hostCount: expectedHostnames.size,
		});
		return jsonResponse(
			{ error: "请先完成 Cloudflare Turnstile 人机验证" },
			403,
		);
	}

	const params = new URLSearchParams({
		secret: env.TURNSTILE_SECRET,
		response: token,
	});
	const ip = getClientIp(request);
	if (ip !== "unknown") {
		params.set("remoteip", ip);
	}

	let result: TurnstileVerifyResponse;
	try {
		const res = await fetch(TURNSTILE_SITEVERIFY_URL, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			signal: AbortSignal.timeout(10_000),
			body: params,
		});
		if (!res.ok) {
			logEvent("warn", "turnstile_siteverify_http_error", {
				action: expectedAction,
				status: res.status,
			});
			return jsonResponse({ error: "人机验证服务暂不可用，已拒绝请求" }, 403);
		}
		result = (await res.json()) as TurnstileVerifyResponse;
	} catch (err) {
		logEvent("warn", "turnstile_siteverify_exception", {
			action: expectedAction,
			error: err instanceof Error ? err.message : String(err),
		});
		return jsonResponse({ error: "人机验证失败，已拒绝请求" }, 403);
	}

	if (
		result.success !== true ||
		result.action !== expectedAction ||
		typeof result.hostname !== "string" ||
		!expectedHostnames.has(result.hostname)
	) {
		logEvent("warn", "turnstile_rejected", {
			action: expectedAction,
			success: result.success === true,
			actionMatch: result.action === expectedAction,
			hostnameAllowed:
				typeof result.hostname === "string" &&
				expectedHostnames.has(result.hostname),
			errorCodes: result["error-codes"] ?? [],
		});
		return jsonResponse({ error: "人机验证未通过，请刷新验证后重试" }, 403);
	}

	return null;
}

function currentMonthUtc(): string {
	return new Date().toISOString().slice(0, 7);
}

function validateR2Key(rawKey: string | null): string | null {
	if (!rawKey) {
		return null;
	}
	const key = rawKey.trim();
	if (key.length < 1 || key.length > 200) {
		return null;
	}
	if (key.includes("..") || key.includes("//") || key.endsWith("/")) {
		return null;
	}
	if (!R2_KEY_PATTERN.test(key)) {
		return null;
	}
	return key;
}

async function getStorageStatus() {
	const month = currentMonthUtc();
	const [totals, monthly] = await Promise.all([
		env.DB.prepare(
			"SELECT COALESCE(SUM(size_bytes), 0) AS used_bytes, COUNT(*) AS object_count FROM r2_objects",
		).first<{ used_bytes: number; object_count: number }>(),
		env.DB.prepare(
			"SELECT class_a_ops, class_b_ops FROM r2_monthly_usage WHERE month = ?",
		)
			.bind(month)
			.first<{ class_a_ops: number; class_b_ops: number }>(),
	]);

	return {
		bucket: "splatsafe-assets",
		used_bytes: Number(totals?.used_bytes ?? 0),
		max_bytes: R2_MAX_STORAGE_BYTES,
		max_file_bytes: R2_MAX_FILE_BYTES,
		object_count: Number(totals?.object_count ?? 0),
		month,
		class_a_ops: Number(monthly?.class_a_ops ?? 0),
		max_class_a_ops: R2_MAX_CLASS_A_PER_MONTH,
		class_b_ops: Number(monthly?.class_b_ops ?? 0),
		max_class_b_ops: R2_MAX_CLASS_B_PER_MONTH,
	};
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
		r2_configured: Boolean(env.R2),
		turnstile_configured: Boolean(
			env.TURNSTILE_SITEKEY && env.TURNSTILE_SECRET,
		),
		turnstile_sitekey: env.TURNSTILE_SITEKEY || "",
		timestamp: new Date().toISOString(),
	});
}

async function handleStorageStatus(): Promise<Response> {
	const quota = await getStorageStatus();
	return jsonResponse(quota);
}

async function handleStorageSmokeTest(request: Request): Promise<Response> {
	const ip = getClientIp(request);
	const limited = await checkRateLimit(
		env.STORAGE_RATE_LIMITER,
		`storage-smoke:${ip}`,
		"storage_smoke",
	);
	if (limited) return limited;

	let bodyToken: unknown = null;
	try {
		const body = (await request.json()) as Record<string, unknown>;
		bodyToken = body["cf-turnstile-response"];
	} catch {
		// Allow token in X-Turnstile-Token header only
	}
	const token = request.headers.get("X-Turnstile-Token") ?? bodyToken;
	const denied = await verifyTurnstile(request, token, "storage_smoke");
	if (denied) return denied;

	const quota = await getStorageStatus();
	if (quota.class_a_ops >= R2_MAX_CLASS_A_PER_MONTH) {
		return jsonResponse(
			{ error: "本月 R2 Class A 写入次数已达硬性熔断上限", quota },
			429,
		);
	}
	if (quota.class_b_ops >= R2_MAX_CLASS_B_PER_MONTH) {
		return jsonResponse(
			{ error: "本月 R2 Class B 读取次数已达硬性熔断上限", quota },
			429,
		);
	}

	const key = `smoke/ui-check-${crypto.randomUUID()}.json`;
	const payload = JSON.stringify({
		check: "splatsafe-r2-smoke",
		ts: new Date().toISOString(),
	});
	const bytes = new TextEncoder().encode(payload);
	if (quota.used_bytes + bytes.byteLength > R2_MAX_STORAGE_BYTES) {
		return jsonResponse(
			{ error: "R2 总存储已达 5 GiB 硬性熔断上限", quota },
			507,
		);
	}

	const now = new Date().toISOString();
	await env.R2.put(key, bytes, {
		httpMetadata: { contentType: "application/json" },
	});
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO r2_monthly_usage (month, class_a_ops, class_b_ops, updated_at)
			 VALUES (?, 1, 1, ?)
			 ON CONFLICT(month) DO UPDATE SET
			   class_a_ops = class_a_ops + 1,
			   class_b_ops = class_b_ops + 1,
			   updated_at = excluded.updated_at`,
		).bind(quota.month, now),
		env.DB.prepare(
			`INSERT INTO r2_objects (object_key, size_bytes, content_type, created_at)
			 VALUES (?, ?, 'application/json', ?)`,
		).bind(key, bytes.byteLength, now),
	]);

	const obj = await env.R2.get(key);
	const readBack = obj ? await obj.text() : null;
	await env.R2.delete(key);
	await env.DB.prepare("DELETE FROM r2_objects WHERE object_key = ?")
		.bind(key)
		.run();

	const updatedQuota = await getStorageStatus();
	if (readBack !== payload) {
		return jsonResponse(
			{ error: "R2 写后读回内容不一致", key, quota: updatedQuota },
			500,
		);
	}

	logEvent("log", "r2_smoke_test_passed", { key, sizeBytes: bytes.byteLength });
	return jsonResponse({
		ok: true,
		key,
		verified: true,
		size_bytes: bytes.byteLength,
		quota: updatedQuota,
	});
}

async function handleStoragePut(request: Request, url: URL): Promise<Response> {
	const ip = getClientIp(request);
	const limited = await checkRateLimit(
		env.STORAGE_RATE_LIMITER,
		`storage-put:${ip}`,
		"storage_put",
	);
	if (limited) return limited;

	const denied = await verifyTurnstile(
		request,
		request.headers.get("X-Turnstile-Token"),
		"storage_put",
	);
	if (denied) return denied;

	const key = validateR2Key(url.searchParams.get("key"));
	if (!key) {
		return jsonResponse(
			{
				error:
					"非法的对象 key（仅允许 smoke/、uploads/、scenes/ 前缀且不含 .. 或 //）",
			},
			400,
		);
	}

	const rawLength = request.headers.get("Content-Length");
	if (rawLength === null || !/^\d+$/.test(rawLength.trim())) {
		return jsonResponse(
			{ error: "缺少有效的 Content-Length 请求头，已拒绝上传以保护免费额度" },
			411,
		);
	}
	const contentLength = Number.parseInt(rawLength.trim(), 10);
	if (!Number.isFinite(contentLength) || contentLength < 0) {
		return jsonResponse({ error: "非法的 Content-Length" }, 400);
	}
	if (contentLength > R2_MAX_FILE_BYTES) {
		logEvent("warn", "r2_put_rejected_file_limit", {
			key,
			contentLength,
			maxFileBytes: R2_MAX_FILE_BYTES,
		});
		return jsonResponse(
			{
				error: `单个文件超过硬性上限（${R2_MAX_FILE_BYTES / (1024 * 1024)} MiB），已熔断拒绝写入`,
				max_file_bytes: R2_MAX_FILE_BYTES,
			},
			413,
		);
	}

	const quota = await getStorageStatus();
	if (quota.class_a_ops >= R2_MAX_CLASS_A_PER_MONTH) {
		logEvent("warn", "r2_put_rejected_class_a_limit", {
			key,
			classAOps: quota.class_a_ops,
			maxClassAOps: R2_MAX_CLASS_A_PER_MONTH,
		});
		return jsonResponse(
			{
				error: "本月 R2 Class A 写入次数已达硬性熔断上限，已拒绝写入",
				quota,
			},
			429,
		);
	}

	const existing = await env.DB.prepare(
		"SELECT size_bytes FROM r2_objects WHERE object_key = ?",
	)
		.bind(key)
		.first<{ size_bytes: number }>();
	const projectedBytes =
		quota.used_bytes - Number(existing?.size_bytes ?? 0) + contentLength;
	if (projectedBytes > R2_MAX_STORAGE_BYTES) {
		logEvent("warn", "r2_put_rejected_storage_limit", {
			key,
			projectedBytes,
			maxBytes: R2_MAX_STORAGE_BYTES,
		});
		return jsonResponse(
			{
				error: "R2 总存储已达 5 GiB 硬性熔断上限，已拒绝写入",
				quota,
			},
			507,
		);
	}

	const contentType =
		request.headers.get("Content-Type")?.trim() || "application/octet-stream";

	if (contentLength === 0) {
		await env.R2.put(key, new ArrayBuffer(0), {
			httpMetadata: { contentType },
		});
	} else {
		if (!request.body) {
			return jsonResponse({ error: "请求体为空" }, 400);
		}
		const fixed = new FixedLengthStream(contentLength);
		const pipePromise = request.body.pipeTo(fixed.writable);
		try {
			await Promise.all([
				pipePromise,
				env.R2.put(key, fixed.readable, {
					httpMetadata: { contentType },
				}),
			]);
		} catch (err) {
			logEvent("warn", "r2_put_stream_error", {
				key,
				error: err instanceof Error ? err.message : String(err),
			});
			return jsonResponse(
				{ error: "上传内容长度与 Content-Length 不匹配或传输中断" },
				400,
			);
		}
	}

	const now = new Date().toISOString();
	const month = currentMonthUtc();
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO r2_monthly_usage (month, class_a_ops, class_b_ops, updated_at)
			 VALUES (?, 1, 0, ?)
			 ON CONFLICT(month) DO UPDATE SET
			   class_a_ops = class_a_ops + 1,
			   updated_at = excluded.updated_at`,
		).bind(month, now),
		env.DB.prepare(
			`INSERT INTO r2_objects (object_key, size_bytes, content_type, created_at)
			 VALUES (?, ?, ?, ?)
			 ON CONFLICT(object_key) DO UPDATE SET
			   size_bytes = excluded.size_bytes,
			   content_type = excluded.content_type,
			   created_at = excluded.created_at`,
		).bind(key, contentLength, contentType, now),
	]);

	const updatedQuota = await getStorageStatus();
	logEvent("log", "r2_object_put", {
		key,
		sizeBytes: contentLength,
		classAOps: updatedQuota.class_a_ops,
	});
	return jsonResponse(
		{
			ok: true,
			key,
			size_bytes: contentLength,
			content_type: contentType,
			quota: updatedQuota,
		},
		201,
	);
}

async function handleStorageGet(url: URL): Promise<Response> {
	const key = validateR2Key(url.searchParams.get("key"));
	if (!key) {
		return jsonResponse({ error: "非法的对象 key" }, 400);
	}

	const quota = await getStorageStatus();
	if (quota.class_b_ops >= R2_MAX_CLASS_B_PER_MONTH) {
		logEvent("warn", "r2_get_rejected_class_b_limit", {
			key,
			classBOps: quota.class_b_ops,
			maxClassBOps: R2_MAX_CLASS_B_PER_MONTH,
		});
		return jsonResponse(
			{
				error: "本月 R2 Class B 读取次数已达硬性熔断上限，已拒绝读取",
				quota,
			},
			429,
		);
	}

	const now = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO r2_monthly_usage (month, class_a_ops, class_b_ops, updated_at)
		 VALUES (?, 0, 1, ?)
		 ON CONFLICT(month) DO UPDATE SET
		   class_b_ops = class_b_ops + 1,
		   updated_at = excluded.updated_at`,
	)
		.bind(quota.month, now)
		.run();

	const obj = await env.R2.get(key);
	if (!obj) {
		return jsonResponse({ error: "对象不存在" }, 404);
	}

	const headers = new Headers();
	obj.writeHttpMetadata(headers);
	if (!headers.has("Content-Type")) {
		headers.set("Content-Type", "application/octet-stream");
	}
	headers.set("ETag", obj.httpEtag);
	headers.set("Cache-Control", "public, max-age=3600");
	return new Response(obj.body, { status: 200, headers });
}

async function handleStorageDelete(
	request: Request,
	url: URL,
): Promise<Response> {
	const ip = getClientIp(request);
	const limited = await checkRateLimit(
		env.STORAGE_RATE_LIMITER,
		`storage-delete:${ip}`,
		"storage_delete",
	);
	if (limited) return limited;

	const denied = await verifyTurnstile(
		request,
		request.headers.get("X-Turnstile-Token"),
		"storage_delete",
	);
	if (denied) return denied;

	const key = validateR2Key(url.searchParams.get("key"));
	if (!key) {
		return jsonResponse({ error: "非法的对象 key" }, 400);
	}

	// DELETE is free on R2.
	await env.R2.delete(key);
	await env.DB.prepare("DELETE FROM r2_objects WHERE object_key = ?")
		.bind(key)
		.run();

	const quota = await getStorageStatus();
	logEvent("log", "r2_object_deleted", { key });
	return jsonResponse({ ok: true, deleted: key, quota });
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
	const ip = getClientIp(request);
	const limited = await checkRateLimit(
		env.JOB_RATE_LIMITER,
		`create-job:${ip}`,
		"create_job",
	);
	if (limited) return limited;

	let body: Record<string, unknown> = {};
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		// Allow empty body when token is provided in X-Turnstile-Token header
	}

	const token =
		request.headers.get("X-Turnstile-Token") ?? body["cf-turnstile-response"];
	const denied = await verifyTurnstile(request, token, "create_job");
	if (denied) return denied;

	const base = getModalBaseUrl();
	if (!isModalConfigured()) {
		return jsonResponse(
			{ error: "Modal 环境变量未配置完成（MODAL_API_URL / TOKEN / SECRET）" },
			503,
		);
	}

	let sceneName = "smoke-test";
	if (typeof body.scene_name === "string" && body.scene_name.trim()) {
		sceneName = body.scene_name.trim().slice(0, 64);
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
			if (pathname === "/api/storage/status" && method === "GET") {
				return await handleStorageStatus();
			}
			if (pathname === "/api/storage/smoke-test" && method === "POST") {
				return await handleStorageSmokeTest(request);
			}
			if (pathname === "/api/storage/object" && method === "PUT") {
				return await handleStoragePut(request, url);
			}
			if (pathname === "/api/storage/object" && method === "GET") {
				return await handleStorageGet(url);
			}
			if (pathname === "/api/storage/object" && method === "DELETE") {
				return await handleStorageDelete(request, url);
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
