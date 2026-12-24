import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				bindings: {
					TURNSTILE_SECRET: "test-turnstile-secret",
					CALLBACK_SECRET: "test-callback-secret",
					MODAL_API_URL: "https://modal.example.test",
					MODAL_TRIGGER_TOKEN: "test-modal-token",
				},
			},
		}),
	],
});
