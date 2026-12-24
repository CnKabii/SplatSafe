import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, it } from "vite-plus/test";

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

it("reports healthy D1 and R2 status on /api/health", async () => {
	const response = await exports.default.fetch("https://example.com/api/health");
	expect(response.status).toBe(200);
	const body = (await response.json()) as {
		ok: boolean;
		d1: string;
		r2_configured: boolean;
	};
	expect(body.ok).toBe(true);
	expect(body.d1).toBe("ok");
	expect(body.r2_configured).toBe(true);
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

it("performs PUT -> GET -> DELETE round-trip and updates quota counters", async () => {
	const payload = JSON.stringify({ ok: true, msg: "r2-test" });
	const byteLen = new TextEncoder().encode(payload).byteLength;
	const key = "smoke/unit-test.json";

	const putRes = await exports.default.fetch(
		`https://example.com/api/storage/object?key=${encodeURIComponent(key)}`,
		{
			method: "PUT",
			headers: {
				"Content-Type": "application/json",
				"Content-Length": String(byteLen),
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

	const statusMid = (await (
		await exports.default.fetch("https://example.com/api/storage/status")
	).json()) as { used_bytes: number; class_a_ops: number; class_b_ops: number };
	expect(statusMid.used_bytes).toBe(byteLen);
	expect(statusMid.class_a_ops).toBeGreaterThanOrEqual(1);
	expect(statusMid.class_b_ops).toBeGreaterThanOrEqual(1);

	const delRes = await exports.default.fetch(
		`https://example.com/api/storage/object?key=${encodeURIComponent(key)}`,
		{ method: "DELETE" },
	);
	expect(delRes.status).toBe(200);

	const statusAfter = (await (
		await exports.default.fetch("https://example.com/api/storage/status")
	).json()) as { used_bytes: number; object_count: number };
	expect(statusAfter.used_bytes).toBe(0);
	expect(statusAfter.object_count).toBe(0);
});

it("rejects oversized uploads (>50 MiB) with HTTP 413", async () => {
	const res = await exports.default.fetch(
		"https://example.com/api/storage/object?key=smoke/too-big.bin",
		{
			method: "PUT",
			headers: {
				"Content-Type": "application/octet-stream",
				"Content-Length": String(60 * 1024 * 1024),
			},
			body: "x",
		},
	);
	expect(res.status).toBe(413);
});

it("rejects uploads with HTTP 429 once monthly Class A cap is hit", async () => {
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
			},
			body: "{}",
		},
	);
	expect(res.status).toBe(429);
});
