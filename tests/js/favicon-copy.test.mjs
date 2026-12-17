import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { glob } from "tinyglobby";

// Load the copy-target seam without the plugin's project-only dependencies.
const source = await fs.readFile(new URL("../../assets/viterex-vite-plugin.js", import.meta.url), "utf8");
const seam = source.slice(source.indexOf("export function resolveCopyTargets("), source.indexOf("// Every dev server"));
const { resolveCopyTargets } = await import(`data:text/javascript,${encodeURIComponent('import fs from "node:fs"; import path from "node:path";\n' + seam)}`);
const viterex = (cwd) => runInNewContext(
	source.slice(source.indexOf("export default function viterex("), source.indexOf("/**\n * Tailwind 4")).replace("export default ", "") + "; viterex;",
	{
		process: { cwd: () => cwd }, path, resolveCopyTargets,
		loadStructureJson: () => ({ css_entry: "style.css", js_entry: "app.js", assets_sub_dir: "assets", svg_optimize_enabled: false }),
		svgOptimizePlugin: () => null, hotFilePlugin: () => ({}), devIndexPlugin: () => ({}),
		viteStaticCopy: (options) => ({ name: "copy", options }),
	},
)({ refresh: false });

test("static copy excludes only the source favicon backup", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viterex-copy-"));
	try {
		for (const file of ["img/favicon.json", "img/favicon.svg", "img/icons/favicon.json", "fonts/favicon.json"]) {
			const target = path.join(dir, "src/assets", file);
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, "fixture");
		}
		for (const copy_dirs of [undefined, "img,fonts"]) {
			const targets = resolveCopyTargets({ copy_dirs, assets_sub_dir: "assets" }, dir);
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

test("static copy drops empty targets without silencing missing or populated sources", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viterex-copy-empty-"));
	const copy = () => viterex(dir).find((plugin) => plugin.name === "copy");
	try {
		// Missing directories retain the static-copy plugin's normal warning/error behaviour.
		assert.equal(copy().options.targets.length, 1);
		assert.equal(copy().options.silent, undefined);
		const img = path.join(dir, "src/assets/img");
		await fs.mkdir(img, { recursive: true });
		assert.equal(copy(), undefined);
		await fs.writeFile(path.join(img, "favicon.json"), "{}");
		assert.equal(copy(), undefined);
		await fs.mkdir(path.join(img, "icons"));
		assert.equal(copy(), undefined);
		await fs.writeFile(path.join(img, "icons/mark.svg"), "<svg/>");
		const { targets, silent } = copy().options;
		assert.equal(silent, undefined);
		assert.equal(targets.length, 1);
		assert.deepEqual(await glob(targets[0].src, { cwd: dir, onlyFiles: true }), ["src/assets/img/icons/mark.svg"]);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test("a folder holding only the backup, dotfiles or a dangling link yields no copy target", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viterex-copy-"));
	try {
		const img = path.join(dir, "src/assets/img");
		await fs.mkdir(img, { recursive: true });
		await fs.writeFile(path.join(img, "favicon.json"), "{}");
		await fs.writeFile(path.join(img, ".DS_Store"), "x");
		await fs.symlink(path.join(img, "gone.svg"), path.join(img, "link.svg"));
		assert.deepEqual(resolveCopyTargets({ assets_sub_dir: "assets" }, dir), []);
		await fs.writeFile(path.join(img, "logo.svg"), "<svg/>");
		assert.equal(resolveCopyTargets({ assets_sub_dir: "assets" }, dir).length, 1);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});
