import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { glob } from "tinyglobby";

// Load the pure seam without the plugin's project-only dependencies.
const source = await fs.readFile(new URL("../../assets/viterex-vite-plugin.js", import.meta.url), "utf8");
const seam = source.slice(source.indexOf("export function resolveCopyTargets("), source.indexOf("// Every dev server"));
const { resolveCopyTargets } = await import(`data:text/javascript,${encodeURIComponent(seam)}`);
const viterex = runInNewContext(
	source.slice(source.indexOf("export default function viterex("), source.indexOf("/**\n * Tailwind 4")).replace("export default ", "") + "; viterex;",
	{
		process, path, resolveCopyTargets,
		loadStructureJson: () => ({ css_entry: "style.css", js_entry: "app.js", assets_sub_dir: "assets", svg_optimize_enabled: false }),
		svgOptimizePlugin: () => null, hotFilePlugin: () => ({}), devIndexPlugin: () => ({}),
		viteStaticCopy: (options) => ({ name: "copy", options }),
	},
);

test("static copy excludes only the source favicon backup", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viterex-copy-"));
	try {
		for (const file of ["img/favicon.json", "img/favicon.svg", "img/icons/favicon.json", "fonts/favicon.json"]) {
			const target = path.join(dir, "src/assets", file);
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, "fixture");
		}
		for (const copy_dirs of [undefined, "img,fonts"]) {
			const targets = resolveCopyTargets({ copy_dirs, assets_sub_dir: "assets" });
			const files = (await Promise.all(targets.map((target) => glob(target.src, { cwd: dir })))).flat().sort();
			assert.deepEqual(files, [
				...(copy_dirs ? ["src/assets/fonts/favicon.json"] : []),
				"src/assets/img/favicon.svg",
				"src/assets/img/icons/favicon.json",
			]);
		}
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test("static copy tolerates an image directory with only the backup or no files", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viterex-copy-empty-"));
	try {
		const img = path.join(dir, "src/assets/img");
		await fs.mkdir(img, { recursive: true });
		for (const backup of [true, false]) {
			if (backup) await fs.writeFile(path.join(img, "favicon.json"), "{}");
			else await fs.unlink(path.join(img, "favicon.json"));
			const { targets, silent } = viterex({ refresh: false }).find((plugin) => plugin.name === "copy").options;
			for (const target of targets) {
				const files = await glob(target.src, { cwd: dir, onlyFiles: true, dot: true, expandDirectories: true });
				assert.deepEqual(files, []);
				// vite-plugin-static-copy rejects an unmatched target unless silent is enabled.
				assert.equal(silent, true);
			}
		}
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});
