import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, it } from "vite-plus/test";

beforeAll(async () => {
	await env.DB.prepare(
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
	).run();
});

it("reports healthy D1 status on /api/health", async () => {
	const response = await exports.default.fetch("https://example.com/api/health");
	expect(response.status).toBe(200);
	const body = (await response.json()) as { ok: boolean; d1: string };
	expect(body.ok).toBe(true);
	expect(body.d1).toBe("ok");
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
