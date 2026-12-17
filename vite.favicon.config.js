import { resolve } from "path";
import { defineConfig } from "vite";

// Second build chain: the Favicon editor (ViteRex → Favicon backend page).
// Separate from vite.config.js because the badge build empties `assets/badge`.
export default defineConfig({
	root: "./assets-src/favicon",
	base: "./",
	build: {
		outDir: "../../assets/favicon",
		emptyOutDir: true,
		sourcemap: false,
		target: "es2022",
		rollupOptions: {
			input: resolve(__dirname, "assets-src/favicon/editor.js"),
			output: {
				format: "iife",
				entryFileNames: "viterex-favicon.js",
				assetFileNames: "viterex-favicon.[ext]",
			},
		},
	},
});
