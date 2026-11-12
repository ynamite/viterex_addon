// Run: VITEREX_NODE_MODULES=/path/to/project/node_modules node --test tests/js/favicon.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { after, test } from "node:test";
import { pathToFileURL, fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const modules = process.env.VITEREX_NODE_MODULES || path.join(root, "node_modules");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viterex-favicon-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
fs.symlinkSync(modules, path.join(dir, "node_modules"));
for (const file of ["viterex-vite-plugin.js", "svgo-config.mjs"]) {
	fs.copyFileSync(path.join(root, "assets", file), path.join(dir, file));
}
fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
let plugin;
let skip;
try {
	plugin = await import(pathToFileURL(path.join(dir, "viterex-vite-plugin.js")));
} catch (error) {
	if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
	skip = "set VITEREX_NODE_MODULES to a ViteRex project's node_modules";
}

test("favicon.svg wins over favicon.png and named variants", { skip }, () => {
	assert.equal(plugin.selectFaviconSource(["favicon.png", "favicon-brand.svg", "favicon.svg"]), "favicon.svg");
	assert.equal(plugin.selectFaviconSource(["favicon-brand.svg", "favicon.png"]), "favicon.png");
});

test("named favicon sources prefer SVG, then alphabetical order", { skip }, () => {
	assert.equal(plugin.selectFaviconSource(["logo.svg", "favicon-brand.svg"]), "favicon-brand.svg");
	assert.equal(plugin.selectFaviconSource(["favicon-z.svg", "favicon-a.png", "favicon-a.svg"]), "favicon-a.svg");
	assert.equal(plugin.selectFaviconSource(["favicon-z.png", "favicon-a.png"]), "favicon-a.png");
});

test("no favicon source returns null", { skip }, () => {
	assert.equal(plugin.selectFaviconSource([]), null);
	assert.equal(plugin.selectFaviconSource(["logo.svg", "favicon.ico", "favicon-brand.jpg"]), null);
});

test("dark favicon sources are excluded from regular selection", { skip }, () => {
	assert.equal(plugin.selectFaviconSource(["favicon-dark.svg", "favicon-brand-dark.png"]), null);
	assert.equal(plugin.selectFaviconSource(["favicon-a-dark.svg", "favicon-brand.png"]), "favicon-brand.png");
});

test("dark source selection prefers exact names, then SVG and alphabetical order", { skip }, () => {
	assert.equal(plugin.selectFaviconDarkSource(["favicon-brand-dark.svg", "favicon-dark.png", "favicon-dark.svg"]), "favicon-dark.svg");
	assert.equal(plugin.selectFaviconDarkSource(["favicon-brand-dark.svg", "favicon-dark.png"]), "favicon-dark.png");
	assert.equal(plugin.selectFaviconDarkSource(["favicon-z-dark.svg", "favicon-a-dark.png", "favicon-a-dark.svg"]), "favicon-a-dark.svg");
	assert.equal(plugin.selectFaviconDarkSource(["favicon-z-dark.png", "favicon-a-dark.png"]), "favicon-a-dark.png");
	assert.equal(plugin.selectFaviconDarkSource(["favicon.svg", "favicon-brand.png"]), null);
});

let generationSkip = skip;
for (const name of ["generate-favicon", "image-adapter-node"]) {
	if (!fs.existsSync(path.join(modules, "@realfavicongenerator", name, "package.json"))) {
		generationSkip = "install @realfavicongenerator/generate-favicon and @realfavicongenerator/image-adapter-node";
	}
}

test("real RFG generation writes seven files and respects cache, missing output and favicon settings", { skip: generationSkip }, async (t) => {
	const cwd = process.cwd();
	t.after(() => process.chdir(cwd));
	process.chdir(dir);
	const dataDir = path.join(dir, "var/data/addons/viterex_addon");
	const imgDir = path.join(dir, "src/assets/img");
	fs.mkdirSync(dataDir, { recursive: true });
	fs.mkdirSync(imgDir, { recursive: true });
	const structure = {
		css_entry: "style.css", js_entry: "main.js", cache_dir: "cache",
		public_dir: "public", site_name: "Test Site", svg_optimize_enabled: false,
	};
	const structureFile = path.join(dataDir, "structure.json");
	const run = async () => {
		fs.writeFileSync(structureFile, JSON.stringify(structure));
		const favicon = plugin.default({ injectConfig: false, refresh: false }).find((p) => p.name === "viterex:favicon");
		assert.ok(favicon, "favicon plugin is assembled by viterex()");
		await favicon.buildStart();
		return favicon;
	};
	const source = path.join(imgDir, "favicon.svg");
	fs.writeFileSync(source, '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" fill="red"/></svg>');
	await run();
	const files = ["favicon.ico", "favicon.svg", "favicon-96x96.png", "apple-touch-icon.png", "web-app-manifest-192x192.png", "web-app-manifest-512x512.png", "site.webmanifest"];
	for (const file of files) assert.ok(fs.statSync(path.join(dir, "public", file)).size > 0, file);
	const manifestPath = path.join(dir, "public/site.webmanifest");
	const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
	assert.equal(manifest.name, "Test Site");
	assert.equal(manifest.short_name, "Test Site");
	const cachePath = path.join(dir, "cache/favicon.json");
	const cached = fs.readFileSync(cachePath, "utf8");
	const output = path.join(dir, "public/favicon.ico");
	fs.utimesSync(output, 1, 1);
	await run();
	assert.equal(fs.statSync(output).mtimeMs, 1000, "unchanged source skips generation");
	fs.rmSync(output);
	await run();
	assert.ok(fs.existsSync(output), "missing output triggers generation");
	structure.site_name = "Changed Site";
	await run();
	assert.equal(JSON.parse(fs.readFileSync(manifestPath, "utf8")).name, "Changed Site");
	assert.notEqual(fs.readFileSync(cachePath, "utf8"), cached);
	structure.favicon_short_name = "Short App";
	fs.utimesSync(output, 1, 1);
	await run();
	assert.equal(JSON.parse(fs.readFileSync(manifestPath, "utf8")).short_name, "Short App");
	assert.equal(JSON.parse(fs.readFileSync(manifestPath, "utf8")).name, "Changed Site");
	assert.notEqual(fs.statSync(output).mtimeMs, 1000, "changed short name triggers generation");
	structure.favicon_theme_color = "#0059a1";
	fs.utimesSync(output, 1, 1);
	await run();
	const themed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
	assert.equal(themed.theme_color, "#0059a1");
	assert.equal(themed.background_color, "#0059a1");
	assert.notEqual(fs.statSync(output).mtimeMs, 1000, "changed theme color triggers generation");
	const touchPath = path.join(dir, "public/apple-touch-icon.png");
	const plainTouch = fs.readFileSync(touchPath);
	const manifestIconPath = path.join(dir, "public/web-app-manifest-192x192.png");
	const plainManifestIcon = fs.readFileSync(manifestIconPath);
	structure.favicon_icon = {
		desktop: {
			regularIconTransformation: { type: "background", backgroundColor: "#123abc" },
			darkIconType: "specific", darkIconTransformation: { type: "invert" },
		},
		touch: { transformation: { type: "background", backgroundColor: "#00ff00", imageScale: 0.5 } },
		webAppManifest: { name: "Ignored override", transformation: { type: "background", backgroundColor: "#00ff00" } },
	};
	const warningsBeforeDark = [];
	const originalWarn = console.warn;
	console.warn = (message) => warningsBeforeDark.push(message);
	try {
		await run();
	} finally {
		console.warn = originalWarn;
	}
	assert.ok(warningsBeforeDark.some((message) => message.includes("regular")), "missing specific dark source warns and falls back");
	assert.notDeepEqual(fs.readFileSync(touchPath), plainTouch, "background transformation changes touch pixels");
	assert.notDeepEqual(fs.readFileSync(manifestIconPath), plainManifestIcon, "background transformation changes manifest icon pixels");
	assert.match(fs.readFileSync(path.join(dir, "public/favicon.svg"), "utf8"), /#123abc/, "desktop background is applied");
	assert.equal(JSON.parse(fs.readFileSync(manifestPath, "utf8")).name, "Changed Site", "appearance cannot override app name");
	assert.equal(JSON.parse(fs.readFileSync(manifestPath, "utf8")).theme_color, "#0059a1");
	const darkSource = path.join(imgDir, "favicon-brand-dark.svg");
	fs.writeFileSync(darkSource, fs.readFileSync(source, "utf8").replace("red", "green"));
	await run();
	const darkSvg = fs.readFileSync(path.join(dir, "public/favicon.svg"), "utf8");
	assert.match(darkSvg, /green/, "specific dark source is embedded in desktop SVG");
	fs.utimesSync(output, 1, 1);
	await run();
	assert.equal(fs.statSync(output).mtimeMs, 1000, "unchanged dark source hits cache");
	fs.writeFileSync(darkSource, fs.readFileSync(darkSource, "utf8").replace("green", "purple"));
	await run();
	assert.notEqual(fs.statSync(output).mtimeMs, 1000, "dark source bytes invalidate cache");
	assert.match(fs.readFileSync(path.join(dir, "public/favicon.svg"), "utf8"), /purple/);
	fs.rmSync(darkSource);
	delete structure.favicon_icon;
	fs.utimesSync(output, 1, 1);
	fs.writeFileSync(source, fs.readFileSync(source, "utf8").replace("red", "blue"));
	await run();
	assert.notEqual(fs.statSync(output).mtimeMs, 1000, "changed source triggers generation");
	fs.rmSync(cachePath);
	fs.utimesSync(output, 1, 1);
	await run();
	assert.notEqual(fs.statSync(output).mtimeMs, 1000, "missing cache triggers generation");
	delete structure.public_dir;
	structure.site_name = "";
	structure.favicon_short_name = "";
	structure.favicon_theme_color = "";
	fs.rmSync(cachePath);
	await run();
	const defaults = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
	assert.equal(defaults.name, "MyWebSite", "empty site name keeps RFG defaults");
	assert.equal(defaults.short_name, "MySite");
	assert.equal(defaults.theme_color, "#ffffff");
	assert.equal(defaults.background_color, "#ffffff");
	const require = createRequire(path.join(dir, "package.json"));
	const sharp = createRequire(require.resolve("@realfavicongenerator/image-adapter-node"))("sharp");
	const pixels = (file) => sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const pixel = ({ data, info }, x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
	fs.writeFileSync(source, `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
		<style>.ink { fill: #000 !important; } .hollow { fill: none; stroke: #000 !important; }</style>
		<defs>
			<linearGradient id="gradient"><stop stop-color="black"/><stop offset="1" stop-color="red"/></linearGradient>
			<mask id="mask" maskUnits="userSpaceOnUse" x="22" y="12" width="6" height="6">
				<rect x="22" y="12" width="6" height="6" fill="white"/><rect x="25" y="12" width="3" height="6" fill="black"/>
			</mask>
			<clipPath id="clip"><rect x="2" y="22" width="3" height="6"/></clipPath>
		</defs>
		<rect class="ink" x="2" y="2" width="6" height="6" fill="black"/>
		<rect x="12" y="2" width="6" height="6" fill="black"/>
		<rect class="ink" x="22" y="2" width="6" height="6" style="fill: #111 !important"/>
		<rect class="hollow" x="2" y="12" width="6" height="6" stroke="none" stroke-width="2"/>
		<rect x="12" y="12" width="6" height="6" fill="url(#gradient)"/>
		<rect x="22" y="12" width="6" height="6" mask="url(#mask)"/>
		<rect x="2" y="22" width="6" height="6" clip-path="url(#clip)"/>
		<rect x="12" y="22" width="6" height="6" fill="none" stroke="none"/>
		<g fill="none"><rect x="22" y="22" width="6" height="6" stroke="black" stroke-width="2"/></g>
	</svg>`);
	await run();
	const pngPath = path.join(dir, "public/favicon-96x96.png");
	assert.deepEqual(pixel(await pixels(pngPath), 15, 15), [0, 0, 0, 255], "empty foreground preserves original class fill");
	structure.favicon_fg_color = "#0059a1";
	fs.utimesSync(output, 1, 1);
	await run();
	assert.notEqual(fs.statSync(output).mtimeMs, 1000, "foreground color invalidates cache");
	for (const file of [pngPath, touchPath, manifestIconPath]) {
		const image = await pixels(file);
		for (const [x, y] of [[5, 5], [15, 5], [25, 5], [2, 15], [15, 15], [23, 15], [3, 25], [22, 25]]) {
			const [r, , b, a] = pixel(image, Math.floor(x * image.info.width / 32), Math.floor(y * image.info.height / 32));
			assert.ok(b > r && b > 120 && a > 200, `blue fill/stroke at ${x},${y} in ${path.basename(file)}`);
		}
	}
	const recolored = await pixels(pngPath);
	for (const [x, y] of [[5, 15], [26, 15], [6, 25], [15, 25], [25, 25]]) {
		assert.equal(pixel(recolored, x * 3, y * 3)[3], 0, `none/mask/clip stays transparent at ${x},${y}`);
	}
	fs.writeFileSync(darkSource, '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#00ff00"/></svg>');
	structure.favicon_icon = { desktop: { darkIconType: "specific" } };
	await run();
	const darkPreview = fs.readFileSync(path.join(dir, "public/favicon.svg"), "utf8")
		.replace(/(#light-icon\s*\{\s*display:)\s*inline/, "$1 none")
		.replace(/(#dark-icon\s*\{\s*display:)\s*none/, "$1 inline");
	assert.deepEqual(pixel(await pixels(Buffer.from(darkPreview)), 500, 500), [0, 255, 0, 255], "specific dark SVG keeps its own color");
	fs.rmSync(darkSource);
	delete structure.favicon_icon;
	structure.favicon_fg_color = "#a10000";
	await run();
	assert.deepEqual(pixel(await pixels(pngPath), 15, 15), [161, 0, 0, 255], "changed foreground recolors cached source");
	fs.copyFileSync(path.join(dir, "public/favicon-96x96.png"), path.join(imgDir, "favicon.png"));
	fs.rmSync(source);
	structure.favicon_fg_color = "#0059a1";
	structure.public_dir = "";
	const pngWarnings = [];
	console.warn = (message) => pngWarnings.push(message);
	try {
		const pngPlugin = await run();
		fs.rmSync(path.join(dir, "favicon.ico"));
		await pngPlugin.buildStart();
		await run();
	} finally {
		console.warn = originalWarn;
	}
	assert.deepEqual(pngWarnings, ["[viterex] favicon_fg_color only applies to SVG sources"]);
	assert.deepEqual(pixel(await pixels(path.join(dir, "favicon-96x96.png")), 15, 15), [161, 0, 0, 255], "PNG source is unchanged");
	for (const file of files) assert.ok(fs.statSync(path.join(dir, file)).size > 0, `classic webroot: ${file}`);
	fs.rmSync(path.join(imgDir, "favicon.png"));
	fs.utimesSync(path.join(dir, "favicon.ico"), 1, 1);
	const warnings = [];
	const warn = console.warn;
	console.warn = (message) => warnings.push(message);
	try {
		await run();
		assert.equal(fs.statSync(path.join(dir, "favicon.ico")).mtimeMs, 1000, "no source preserves static files");
		assert.equal(warnings.length, 0, "no source is silent");
		fs.writeFileSync(source, "invalid SVG");
		await run();
		assert.ok(warnings.some((message) => message.includes("favicon generation failed")), "invalid source warns without throwing");
	} finally {
		console.warn = warn;
	}
});
