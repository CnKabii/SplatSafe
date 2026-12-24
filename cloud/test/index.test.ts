import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";

const PROD_HOST = "splatsafe-smoke.splatsafe.workers.dev";

function mockSiteverify(
	payload: { success: boolean; action?: string; hostname?: string },
	status = 200,
) {
	return vi.spyOn(globalThis, "fetch").mockImplementation(
		async () =>
			new Response(JSON.stringify(payload), {
				status,
				headers: { "Content-Type": "application/json" },
			}),
	);
}

beforeAll(async () => {
	await env.DB.batch([
		env.DB.prepare(
			`CREATE TABLE IF NOT EXISTS jobs (
				id TEXT PRIMARY KEY,
				kind TEXT NOT NULL DEFAULT 'gpu_smoke',
				scene_name TEXT NOT NULL DEFAULT 'smoke-test',
				status TEXT NOT NULL DEFAULT 'queued',
				progress INTEGER NOT NULL DEFAULT 0,
				message TEXT,
				modal_call_id TEXT,
				result_json TEXT,
				error TEXT,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL
			)`,
		),
		env.DB.prepare(
			`CREATE TABLE IF NOT EXISTS r2_objects (
				object_key TEXT PRIMARY KEY,
				size_bytes INTEGER NOT NULL,
				content_type TEXT,
				created_at TEXT NOT NULL
			)`,
		),
		env.DB.prepare(
			`CREATE TABLE IF NOT EXISTS r2_monthly_usage (
				month TEXT PRIMARY KEY,
				class_a_ops INTEGER NOT NULL DEFAULT 0,
				class_b_ops INTEGER NOT NULL DEFAULT 0,
				updated_at TEXT NOT NULL
			)`,
		),
	]);
});

afterEach(() => {
	vi.restoreAllMocks();
});

it("reports healthy D1, R2, and Turnstile status on /api/health", async () => {
	const response = await exports.default.fetch("https://example.com/api/health");
	expect(response.status).toBe(200);
	const body = (await response.json()) as {
		ok: boolean;
		d1: string;
		r2_configured: boolean;
		turnstile_configured: boolean;
	};
	expect(body.ok).toBe(true);
	expect(body.d1).toBe("ok");
	expect(body.r2_configured).toBe(true);
	expect(body.turnstile_configured).toBe(true);
});

it("rejects callback requests with an invalid HMAC signature", async () => {
	const response = await exports.default.fetch(
		"https://example.com/api/jobs/test-id/callback",
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-SplatSafe-Signature": "sha256=deadbeef",
			},
			body: JSON.stringify({ status: "completed", progress: 100 }),
		},
	);
	expect(response.status).toBe(401);
});

it("blocks mutating endpoints without a Turnstile token (403)", async () => {
	const [rJob, rPut, rDel, rSmoke] = await Promise.all([
		exports.default.fetch("https://example.com/api/jobs", {
			method: "POST",
			headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.1.1.1" },
			body: JSON.stringify({ scene_name: "bot-test" }),
		}),
		exports.default.fetch("https://example.com/api/storage/object?key=smoke/a.json", {
			method: "PUT",
			headers: { "Content-Length": "2", "CF-Connecting-IP": "1.1.1.2" },
			body: "{}",
		}),
		exports.default.fetch("https://example.com/api/storage/object?key=smoke/a.json", {
			method: "DELETE",
			headers: { "CF-Connecting-IP": "1.1.1.3" },
		}),
		exports.default.fetch("https://example.com/api/storage/smoke-test", {
			method: "POST",
			headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.1.1.4" },
			body: "{}",
		}),
	]);
	expect(rJob.status).toBe(403);
	expect(rPut.status).toBe(403);
	expect(rDel.status).toBe(403);
	expect(rSmoke.status).toBe(403);
});

it("rejects wrong action, wrong hostname, and siteverify failure (fail closed)", async () => {
	mockSiteverify({ success: true, action: "wrong_action", hostname: PROD_HOST });
	const wrongAction = await exports.default.fetch(
		"https://example.com/api/storage/smoke-test",
		{
			method: "POST",
			headers: { "X-Turnstile-Token": "tok-1", "CF-Connecting-IP": "2.2.2.1" },
		},
	);
	expect(wrongAction.status).toBe(403);

	vi.restoreAllMocks();
	mockSiteverify({ success: true, action: "storage_smoke", hostname: "evil.example" });
	const wrongHost = await exports.default.fetch(
		"https://example.com/api/storage/smoke-test",
		{
			method: "POST",
			headers: { "X-Turnstile-Token": "tok-2", "CF-Connecting-IP": "2.2.2.2" },
		},
	);
	expect(wrongHost.status).toBe(403);

	vi.restoreAllMocks();
	vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
	const failedNet = await exports.default.fetch(
		"https://example.com/api/storage/smoke-test",
		{
			method: "POST",
			headers: { "X-Turnstile-Token": "tok-3", "CF-Connecting-IP": "2.2.2.3" },
		},
	);
	expect(failedNet.status).toBe(403);
});

it("reports hard R2 free-tier limits on /api/storage/status", async () => {
	const response = await exports.default.fetch(
		"https://example.com/api/storage/status",
	);
	expect(response.status).toBe(200);
	const body = (await response.json()) as {
		max_bytes: number;
		max_file_bytes: number;
		max_class_a_ops: number;
		max_class_b_ops: number;
	};
	expect(body.max_bytes).toBe(5 * 1024 * 1024 * 1024);
	expect(body.max_file_bytes).toBe(50 * 1024 * 1024);
	expect(body.max_class_a_ops).toBe(200_000);
	expect(body.max_class_b_ops).toBe(2_000_000);
});

it("performs PUT -> GET -> DELETE and smoke-test with valid Turnstile", async () => {
	const payload = JSON.stringify({ ok: true, msg: "r2-test" });
	const byteLen = new TextEncoder().encode(payload).byteLength;
	const key = "smoke/unit-test.json";

	mockSiteverify({ success: true, action: "storage_put", hostname: PROD_HOST });
	const putRes = await exports.default.fetch(
		`https://example.com/api/storage/object?key=${encodeURIComponent(key)}`,
		{
			method: "PUT",
			headers: {
				"Content-Type": "application/json",
				"Content-Length": String(byteLen),
				"X-Turnstile-Token": "valid-put-tok",
				"CF-Connecting-IP": "3.3.3.1",
			},
			body: payload,
		},
	);
	expect(putRes.status).toBe(201);

	const getRes = await exports.default.fetch(
		`https://example.com/api/storage/object?key=${encodeURIComponent(key)}`,
	);
	expect(getRes.status).toBe(200);
	expect(await getRes.text()).toBe(payload);

	vi.restoreAllMocks();
	mockSiteverify({ success: true, action: "storage_delete", hostname: PROD_HOST });
	const delRes = await exports.default.fetch(
		`https://example.com/api/storage/object?key=${encodeURIComponent(key)}`,
		{
			method: "DELETE",
			headers: {
				"X-Turnstile-Token": "valid-del-tok",
				"CF-Connecting-IP": "3.3.3.2",
			},
		},
	);
	expect(delRes.status).toBe(200);

	vi.restoreAllMocks();
	mockSiteverify({ success: true, action: "storage_smoke", hostname: PROD_HOST });
	const smokeRes = await exports.default.fetch(
		"https://example.com/api/storage/smoke-test",
		{
			method: "POST",
			headers: {
				"X-Turnstile-Token": "valid-smoke-tok",
				"CF-Connecting-IP": "3.3.3.3",
			},
		},
	);
	expect(smokeRes.status).toBe(200);
	const smokeBody = (await smokeRes.json()) as {
		ok: boolean;
		verified: boolean;
		quota: { used_bytes: number; object_count: number };
	};
	expect(smokeBody.ok).toBe(true);
	expect(smokeBody.verified).toBe(true);
	expect(smokeBody.quota.used_bytes).toBe(0);
	expect(smokeBody.quota.object_count).toBe(0);
});

it("rejects oversized uploads (>50 MiB) with HTTP 413 after Turnstile", async () => {
	mockSiteverify({ success: true, action: "storage_put", hostname: PROD_HOST });
	const res = await exports.default.fetch(
		"https://example.com/api/storage/object?key=smoke/too-big.bin",
		{
			method: "PUT",
			headers: {
				"Content-Type": "application/octet-stream",
				"Content-Length": String(60 * 1024 * 1024),
				"X-Turnstile-Token": "valid-put-tok",
				"CF-Connecting-IP": "4.4.4.1",
			},
			body: "x",
		},
	);
	expect(res.status).toBe(413);
});

it("enforces job rate limit (5/min) with HTTP 429", async () => {
	const statuses: number[] = [];
	for (let i = 0; i < 6; i++) {
		const res = await exports.default.fetch("https://example.com/api/jobs", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"CF-Connecting-IP": "9.9.9.9",
			},
			body: JSON.stringify({ scene_name: "rate-limit-test" }),
		});
		statuses.push(res.status);
	}
	expect(statuses.slice(0, 5)).toEqual([403, 403, 403, 403, 403]);
	expect(statuses[5]).toBe(429);
});

it("rejects uploads with HTTP 429 once monthly Class A cap is hit", async () => {
	mockSiteverify({ success: true, action: "storage_put", hostname: PROD_HOST });
	const month = new Date().toISOString().slice(0, 7);
	await env.DB.prepare(
		`INSERT INTO r2_monthly_usage (month, class_a_ops, class_b_ops, updated_at)
		 VALUES (?, 200000, 0, ?)
		 ON CONFLICT(month) DO UPDATE SET class_a_ops = 200000`,
	)
		.bind(month, new Date().toISOString())
		.run();

	const res = await exports.default.fetch(
		"https://example.com/api/storage/object?key=smoke/capped.json",
		{
			method: "PUT",
			headers: {
				"Content-Type": "application/json",
				"Content-Length": "2",
				"X-Turnstile-Token": "valid-put-tok",
				"CF-Connecting-IP": "5.5.5.1",
			},
			body: "{}",
		},
	);
	expect(res.status).toBe(429);
});
