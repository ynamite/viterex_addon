import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { glob } from "tinyglobby";

// Load the pure seam without the plugin's project-only dependencies.
const source = await fs.readFile(new URL("../../assets/viterex-vite-plugin.js", import.meta.url), "utf8");
const seam = source.slice(source.indexOf("export function resolveCopyTargets("), source.indexOf("// Every dev server"));
const { resolveCopyTargets } = await import(`data:text/javascript,${encodeURIComponent(seam)}`);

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
