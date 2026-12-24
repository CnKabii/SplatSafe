import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "splatsafe-smoke",
		compatibilityDate: "2026-12-24",
		entrypoint,
		assets: {
			runWorkerFirst: ["/api/*"],
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.2 },
			issues: { enabled: true },
		},
		env: {
			DB: bindings.d1({
				id: "e01cebcd-6f04-4f09-92dd-6e77923af26a",
				name: "splatsafe-smoke",
			}),
			R2: bindings.r2({
				name: "splatsafe-assets",
			}),
			ASSETS: bindings.assets(),
			TURNSTILE_SITEKEY: bindings.text("0x4AAAAAAG_Rkhyx8ddLhkvQ"),
			TURNSTILE_HOSTNAMES: bindings.text(
				"splatsafe-smoke.splatsafe.workers.dev",
			),
			TURNSTILE_SECRET: bindings.secret(),
			JOB_RATE_LIMITER: bindings.rateLimit({
				namespace: "1001",
				simple: { limit: 5, period: 60 },
			}),
			STORAGE_RATE_LIMITER: bindings.rateLimit({
				namespace: "1002",
				simple: { limit: 20, period: 60 },
			}),
			MODAL_API_URL: bindings.secret(),
			MODAL_TRIGGER_TOKEN: bindings.secret(),
			CALLBACK_SECRET: bindings.secret(),
		},
	},
});
