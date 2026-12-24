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
			MODAL_API_URL: bindings.secret(),
			MODAL_TRIGGER_TOKEN: bindings.secret(),
			CALLBACK_SECRET: bindings.secret(),
		},
	},
});
