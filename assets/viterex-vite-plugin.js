/**
 * ViteRex — Vite plugin (Laravel-vite-plugin-style).
 *
 * Shipped INSIDE the addon at `viterex-addon/assets/viterex-vite-plugin.js`.
 * Redaxo's package manager auto-copies the addon's `assets/` tree to
 * `<frontend>/assets/addons/viterex_addon/` on every (re)install — so this file
 * lands at the location the user's `vite.config.js` imports from.
 *
 * Default usage (scaffolded vite.config.js):
 *
 *   import { defineConfig } from "vite";
 *   import tailwindcss from "@tailwindcss/vite";
 *   import viterex, { fixTailwindFullReload } from "./public/assets/addons/viterex_addon/viterex-vite-plugin.js";
 *
 *   export default defineConfig({
 *     plugins: [tailwindcss(), fixTailwindFullReload(), viterex()],
 *   });
 *
 * Customizing:
 *
 *   viterex({ input: ["src/admin/main.js"] })       // override entries
 *   viterex({ refresh: ["src/templates/**\/*.php"] }) // narrower live-reload
 *   viterex({ refresh: false })                      // disable live-reload
 *   viterex({ detectTls: false })                    // skip mkcert auto-detect
 *   viterex({ injectConfig: false })                 // ESCAPE HATCH: keep only hot-file
 *
 * Anything you put in your own `defineConfig({...})` wins via Vite's mergeConfig.
 */
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import browserslist from "browserslist";
import { browserslistToTargets } from "lightningcss";
import liveReload from "vite-plugin-live-reload";
import { viteStaticCopy } from "vite-plugin-static-copy";
import VITEREX_SVGO_CONFIG from "./svgo-config.mjs";

const STRUCTURE_PATH_CANDIDATES = [
	"var/data/addons/viterex_addon/structure.json", // modern (ydeploy)
	"redaxo/data/addons/viterex_addon/structure.json", // classic, theme
];

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEV_INDEX_HTML_PATH = path.join(PLUGIN_DIR, "dev-server-index.html");

function loadStructureJson(cwd = process.cwd()) {
	for (const rel of STRUCTURE_PATH_CANDIDATES) {
		const abs = path.resolve(cwd, rel);
		if (fs.existsSync(abs)) {
			try {
				return JSON.parse(fs.readFileSync(abs, "utf8"));
			} catch (e) {
				throw new Error(`[viterex] Failed to parse ${rel}: ${e.message}`);
			}
		}
	}
	throw new Error(
		"[viterex] structure.json not found at var/data/addons/viterex_addon/ or redaxo/data/addons/viterex_addon/. " +
			"Open the Redaxo backend → AddOns → ViteRex → Settings, save the form to seed it.",
	);
}

function detectTlsCerts(cwd) {
	const key = path.resolve(cwd, "localhost+2-key.pem");
	const cert = path.resolve(cwd, "localhost+2.pem");
	if (fs.existsSync(key) && fs.existsSync(cert)) {
		return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
	}
	return null;
}

export function resolveCopyTargets(structure) {
	const dirs = (structure.copy_dirs || "img")
		.split(",")
		.map((d) => d.trim())
		.filter(Boolean);
	const sourceRel = (structure.assets_source_dir || "src/assets").replace(/^\/+|\/+$/g, "");
	return dirs.map((dir) => ({
		// `**/*`, not `*`: subfolders (`img/icons/…`) must ship too, or
		// Assets::inline()/url() find nothing in a build.
		src: `${sourceRel}/${dir}/**/*`,
		dest: `${structure.assets_sub_dir}/${dir}`,
		// vite-plugin-static-copy v4 preserves the matched path's directory
		// tree under `dest`. Strip only the source base (`src/assets/img`), so
		// `src/assets/img/icons/foo.svg` lands at `<outDir>/assets/img/icons/foo.svg`.
		rename: { stripBase: `${sourceRel}/${dir}`.split("/").length },
	}));
}

// Every dev server answers here with its project's id, so a starting server can
// tell this project's live server apart from a stale hot file or another
// project's server that took over the port.
const HOT_ID_PATH = "/@viterex/hot-id";

// Process-wide, not module state: the config (and this file with it) is
// re-bundled on every server restart. Maps hot file → the URL this process
// wrote last (only that one is ours to delete on exit).
const ownedHotUrls = (globalThis.__viterexOwnedHotUrls ??= new Map());

function servesProject(url, id) {
	return new Promise((resolve) => {
		const client = url.startsWith("https:") ? https : http;
		// Local identity probe only: the dev certificate (mkcert) is often not in Node's trust store.
		const request = client.get(url + HOT_ID_PATH, { rejectUnauthorized: false, timeout: 500 }, (response) => {
			let body = "";
			response.on("data", (chunk) => (body += chunk));
			response.on("end", () => resolve(response.statusCode === 200 && body === id));
		});
		request.on("timeout", () => request.destroy());
		request.on("error", () => resolve(false));
	});
}

function hotFilePlugin(hotFilePath) {
	const id = createHash("sha1").update(hotFilePath).digest("hex");
	return {
		name: "viterex:hot-file",
		configureServer(server) {
			server.middlewares.use(HOT_ID_PATH, (_req, res) => res.end(id));
			server.httpServer?.once("listening", async () => {
				const address = server.httpServer.address();
				if (!address || typeof address === "string") return;
				const host = address.address === "::" || address.address === "0.0.0.0" ? "localhost" : address.address;
				const protocol = server.config.server.https ? "https" : "http";
				const url = `${protocol}://${host}:${address.port}`;
				// One dev server per project: a second one would take over the hot file
				// and delete it on exit while the first keeps running.
				const current = fs.existsSync(hotFilePath) ? fs.readFileSync(hotFilePath, "utf8").trim() : "";
				if (current && current !== url && (await servesProject(current, id))) {
					ownedHotUrls.delete(hotFilePath);
					server.config.logger.error(`[viterex] This project's dev server already runs at ${current}. Not starting a second one.`);
					process.exit(1);
				}
				// a config restart may have replaced this server while the probe ran
				if (!server.httpServer.listening) return;
				fs.writeFileSync(hotFilePath, url);
				ownedHotUrls.set(hotFilePath, url);
			});

			if (!globalThis.__viterexExitHandlersBound) {
				process.on("exit", () => {
					for (const [file, url] of ownedHotUrls) {
						try {
							if (fs.readFileSync(file, "utf8").trim() === url) fs.rmSync(file);
						} catch {
							// already gone
						}
					}
				});
				process.on("SIGINT", () => process.exit());
				process.on("SIGTERM", () => process.exit());
				process.on("SIGHUP", () => process.exit());
				globalThis.__viterexExitHandlersBound = true;
			}
		},
	};
}

/**
 * Walk a directory recursively and return the absolute paths of every `.svg`
 * file found under it. Tolerant: missing dir → empty list, no throw.
 */
async function walkSvgs(dir) {
	const out = [];
	let entries;
	try {
		entries = await fs.promises.readdir(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const ent of entries) {
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) {
			out.push(...(await walkSvgs(full)));
		} else if (ent.isFile() && ent.name.endsWith(".svg")) {
			out.push(full);
		}
	}
	return out;
}

/**
 * Lazily import svgo from the user's node_modules. Returns the `optimize`
 * function or null if the package isn't installed (e.g., user just upgraded
 * the addon and hasn't run `npm install` yet). Cached after first resolve.
 */
let _svgoLoader = null;
async function loadSvgo() {
	if (_svgoLoader === null) {
		_svgoLoader = (async () => {
			try {
				const mod = await import("svgo");
				return mod.optimize;
			} catch {
				console.warn("[viterex] svgo not installed — SVG optimization disabled. Run `npm install` to enable.");
				return null;
			}
		})();
	}
	return _svgoLoader;
}

let _faviconLoader = null;
async function loadFaviconGenerator() {
	if (_faviconLoader === null) {
		_faviconLoader = (async () => {
			try {
				const [generator, adapter] = await Promise.all([
					import("@realfavicongenerator/generate-favicon"),
					import("@realfavicongenerator/image-adapter-node"),
				]);
				const { version } = createRequire(import.meta.url)("@realfavicongenerator/generate-favicon/package.json");
				return { ...generator, ...adapter, version };
			} catch {
				console.warn("[viterex] @realfavicongenerator/* not installed — favicon generation disabled. Run `npm install`.");
				return null;
			}
		})();
	}
	return _faviconLoader;
}

export function selectFaviconSource(files) {
	if (files.includes("favicon.svg")) return "favicon.svg";
	if (files.includes("favicon.png")) return "favicon.png";
	const candidates = files.filter((file) => /^favicon-.*\.(svg|png)$/.test(file) && !/-dark\.(svg|png)$/.test(file)).sort();
	return candidates.find((file) => file.endsWith(".svg")) || candidates[0] || null;
}

export function selectFaviconDarkSource(files) {
	if (files.includes("favicon-dark.svg")) return "favicon-dark.svg";
	if (files.includes("favicon-dark.png")) return "favicon-dark.png";
	const candidates = files.filter((file) => /^favicon-.*-dark\.(svg|png)$/.test(file)).sort();
	return candidates.find((file) => file.endsWith(".svg")) || candidates[0] || null;
}

const FAVICON_FILES = [
	"favicon.ico", "favicon.svg", "favicon-96x96.png", "apple-touch-icon.png",
	"web-app-manifest-192x192.png", "web-app-manifest-512x512.png", "site.webmanifest",
];

function faviconPlugin({ srcDir, outDir, cachePath, siteName, shortName, themeColor, fgColor, iconSettings }) {
	const cwd = process.cwd();
	let warnedAboutPng = false;
	async function generate() {
		try {
			const imgDir = path.join(srcDir, "img");
			if (!fs.existsSync(imgDir)) return;
			const files = fs.readdirSync(imgDir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
			const source = selectFaviconSource(files);
			if (!source) return;
			if (source.startsWith("favicon-") && files.filter((file) => /^favicon-.*\.(svg|png)$/.test(file) && !/-dark\.(svg|png)$/.test(file)).length > 1) {
				console.warn(`[viterex] multiple favicon sources found; using ${source} (SVG preferred, then alphabetical).`);
			}
			const rfg = await loadFaviconGenerator();
			if (!rfg) return;
			const sourcePath = path.join(imgDir, source);
			const darkSource = iconSettings?.desktop?.darkIconType === "specific" ? selectFaviconDarkSource(files) : null;
			const darkPath = darkSource ? path.join(imgDir, darkSource) : null;
			const hash = sha1(Buffer.concat([
				fs.readFileSync(sourcePath), darkPath ? fs.readFileSync(darkPath) : Buffer.alloc(0),
				Buffer.from(JSON.stringify([siteName, shortName, themeColor, fgColor, iconSettings, rfg.version])),
			]));
			if (loadOptimizationCache(cachePath).hash === hash && FAVICON_FILES.every((file) => fs.existsSync(path.join(outDir, file)))) return;
			const icon = rfg.initFaviconIconSettings();
			for (const [group, key] of [
				["desktop", "regularIconTransformation"], ["desktop", "darkIconTransformation"],
				["touch", "transformation"], ["webAppManifest", "transformation"],
			]) {
				const overrides = iconSettings?.[group]?.[key];
				for (const property of Object.keys(icon[group][key])) {
					if (overrides && Object.hasOwn(overrides, property)) icon[group][key][property] = overrides[property];
				}
			}
			if (["none", "regular", "specific"].includes(iconSettings?.desktop?.darkIconType)) {
				icon.desktop.darkIconType = iconSettings.desktop.darkIconType;
			}
			if (icon.desktop.darkIconType === "specific" && !darkPath) {
				console.warn("[viterex] specific dark favicon source missing; falling back to regular icon.");
				icon.desktop.darkIconType = "regular";
			}
			if (siteName) {
				icon.webAppManifest.name = siteName;
			}
			if (shortName) {
				icon.webAppManifest.shortName = shortName;
				icon.touch.appTitle = shortName;
			}
			if (themeColor) {
				icon.webAppManifest.themeColor = themeColor;
				icon.webAppManifest.backgroundColor = themeColor;
			}
			const masterIcon = { icon: await rfg.loadAndConvertToSvg(sourcePath) };
			const adapter = await rfg.getNodeImageAdapter();
			if (/^#[0-9a-fA-F]{6}$/.test(fgColor)) {
				if (source.endsWith(".svg")) {
					const width = masterIcon.icon.width();
					const height = masterIcon.icon.height();
					const colored = adapter.createSvg().size(width, height).viewbox(0, 0, width, height);
					// Color the rendered alpha to preserve masks/clip paths and override all source paints.
					const filter = colored.defs().element("filter").attr({ filterUnits: "userSpaceOnUse", x: 0, y: 0, width, height });
					filter.element("feFlood").attr("flood-color", fgColor);
					filter.element("feComposite").attr({ in2: "SourceGraphic", operator: "in" });
					colored.group().add(masterIcon.icon).css("filter", `url(#${filter.id()})`);
					masterIcon.icon = colored;
				} else if (!warnedAboutPng) {
					console.warn("[viterex] favicon_fg_color only applies to SVG sources");
					warnedAboutPng = true;
				}
			}
			if (darkPath) masterIcon.darkIcon = await rfg.loadAndConvertToSvg(darkPath);
			const generated = await rfg.generateFaviconFiles(
				masterIcon,
				{ icon, path: "/" },
				adapter,
			);
			fs.mkdirSync(outDir, { recursive: true });
			for (const file of FAVICON_FILES) {
				const content = generated[file];
				fs.writeFileSync(path.join(outDir, file), content instanceof Blob ? Buffer.from(await content.arrayBuffer()) : content);
			}
			persistOptimizationCache(cachePath, { hash });
			console.log(`[viterex] favicon generated from ${path.relative(cwd, sourcePath).replace(/\\/g, "/")}`);
		} catch (e) {
			console.warn(`[viterex] favicon generation failed: ${e.message}`);
		}
	}
	return {
		name: "viterex:favicon",
		buildStart: generate,
		configureServer(server) {
			server.httpServer?.once("listening", generate);
		},
	};
}

/**
 * Optimize one SVG file in place. Uses the shared OptimizationCache JSON
 * to skip files already in optimal form (sha1 of current on-disk content
 * matches the recorded value).
 *
 * Returns one of: "optimized" (file changed + cache updated),
 * "skipped" (cache hit OR optimizer no-op'd), "error" (read/write/svgo
 * failure — warning printed).
 */
async function optimizeSvgFile(absPath, optimize, cache, cwd) {
	let raw;
	try {
		raw = await fs.promises.readFile(absPath, "utf8");
	} catch {
		return "error";
	}
	const rel = path.relative(cwd, absPath).replace(/\\/g, "/");
	const currentHash = sha1(raw);
	if (cache[rel] === currentHash) return "skipped";

	let result;
	try {
		result = optimize(raw, VITEREX_SVGO_CONFIG);
	} catch (e) {
		console.warn(`[viterex] svgo failed on ${absPath}: ${e.message}`);
		return "error";
	}
	const finalBytes = result?.data || raw;
	if (finalBytes !== raw) {
		try {
			await fs.promises.writeFile(absPath, finalBytes, "utf8");
		} catch (e) {
			console.warn(`[viterex] could not write optimized ${absPath}: ${e.message}`);
			return "error";
		}
		cache[rel] = sha1(finalBytes);
		return "optimized";
	}
	// optimizer was a no-op (file already optimal); record sha1 anyway so
	// next run skips the SVGO call
	cache[rel] = currentHash;
	return "skipped";
}

/**
 * Read the optimization cache JSON. Returns an empty object if the file
 * doesn't exist, is unreadable, or contains invalid JSON. Mirrors the
 * fail-open semantics of `lib/Svg/OptimizationCache.php`'s `load()`.
 */
function loadOptimizationCache(cachePath) {
	if (!cachePath) return {};
	try {
		const raw = fs.readFileSync(cachePath, "utf8");
		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const out = {};
		for (const [k, v] of Object.entries(parsed)) {
			if (typeof k === "string" && typeof v === "string") out[k] = v;
		}
		return out;
	} catch {
		return {};
	}
}

/**
 * Persist the optimization cache JSON. Errors are warned-but-not-thrown:
 * cache persistence is best-effort, never load-bearing. On the next run we
 * just re-derive from disk.
 */
function persistOptimizationCache(cachePath, cache) {
	if (!cachePath) return;
	try {
		fs.mkdirSync(path.dirname(cachePath), { recursive: true });
		fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2));
	} catch (e) {
		console.warn(`[viterex] could not persist ${path.basename(cachePath)}: ${e.message}`);
	}
}

function sha1(content) {
	return createHash("sha1").update(content).digest("hex");
}

/**
 * SVG optimization plugin. In dev (`configureServer`) and build
 * (`buildStart`): walks `<assets_source_dir>` and optimizes 1:1 in place.
 * The media pool is NOT touched here: uploads are optimized on the way in
 * (lib/Svg/SvgHook.php), and rewriting `<media_dir>` on build changed the
 * client's files behind REDAXO's back (rex_media kept the old size/date,
 * caches keyed on them went stale). The shared
 * OptimizationCache (sidecar JSON at `<cache_dir>/svg-optimized.json`)
 * means subsequent runs skip files that haven't changed since their
 * last optimize.
 *
 * Skipped (returns null) when toggle is disabled — caller filters nulls
 * out of the plugin array.
 */
function svgOptimizePlugin({ enabled, srcDir, cachePath }) {
	if (!enabled) return null;
	const scanned = new Set();
	const cache = loadOptimizationCache(cachePath);
	const cwd = process.cwd();

	async function scanDir(dir, label) {
		if (!dir || !fs.existsSync(dir)) return;
		const optimize = await loadSvgo();
		if (!optimize) return;
		const files = await walkSvgs(dir);
		const counts = { optimized: 0, skipped: 0, errors: 0 };
		for (const file of files) {
			if (scanned.has(file)) continue;
			scanned.add(file);
			const r = await optimizeSvgFile(file, optimize, cache, cwd);
			counts[r === "error" ? "errors" : r]++;
		}
		if (counts.optimized > 0 || counts.errors > 0) {
			console.log(
				`[viterex] svg ${label}: optimized=${counts.optimized} skipped=${counts.skipped} errors=${counts.errors}`,
			);
		}
	}

	return {
		name: "viterex:svg-optimize",
		async buildStart() {
			await scanDir(srcDir, "assets");
			persistOptimizationCache(cachePath, cache);
		},
		configureServer(server) {
			server.httpServer?.once("listening", async () => {
				await scanDir(srcDir, "assets");
				persistOptimizationCache(cachePath, cache);
			});
		},
	};
}

/**
 * Vite middleware that serves a friendly landing page at "/" and "/index.html"
 * on the dev-server URL — instead of letting curious developers hit a blank
 * page when they accidentally navigate to the Vite host. The page tells them
 * the dev server is running and links back to the project's actual host_url.
 */
function devIndexPlugin(hostUrl) {
	return {
		name: "viterex:dev-index",
		apply: "serve",
		configureServer(server) {
			return () => {
				server.middlewares.use((req, res, next) => {
					const url = (req.url ?? "").split("?")[0];
					if (url !== "/" && url !== "/index.html") {
						next();
						return;
					}
					if (!fs.existsSync(DEV_INDEX_HTML_PATH)) {
						next();
						return;
					}
					try {
						const tpl = fs.readFileSync(DEV_INDEX_HTML_PATH, "utf8");
						const safeHost = (hostUrl || "/").replace(/[<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
						res.statusCode = 200;
						res.setHeader("Content-Type", "text/html; charset=utf-8");
						res.end(tpl.replace(/\{\{HOST_URL\}\}/g, safeHost));
					} catch (e) {
						console.warn(`[viterex] dev-index render failed: ${e.message}`);
						next();
					}
				});
			};
		},
	};
}

/**
 * Main plugin entry. Returns an array of Vite plugins.
 *
 * @param {object} [options]
 * @param {string[]} [options.input] - Override entry points (default: [css_entry, js_entry] from structure.json).
 * @param {boolean|string[]} [options.refresh=true] - Live-reload globs. true = use refresh_globs from structure.json; false = disabled; array = override.
 * @param {boolean} [options.detectTls=true] - Auto-detect mkcert localhost+2 certs at project root when https_enabled is on.
 * @param {boolean} [options.injectConfig=true] - Inject build/server/css/resolve via Vite's config() hook. Set false to keep ONLY side effects (hot file).
 */
export default function viterex(options = {}) {
	const { input, refresh = true, detectTls = true, injectConfig = true } = options;
	const structure = loadStructureJson();
	const cwd = process.cwd();

	// All structure.json paths are relative to project root; resolve to absolutes here.
	const hotFileFs = path.resolve(cwd, structure.hot_file || ".vite-hot");
	const outDirFs = path.resolve(cwd, structure.out_dir || "public/dist");
	const assetsSourceFs = path.resolve(cwd, structure.assets_source_dir || "src/assets");

	const resolvedInputs = input
		? input.map((p) => path.resolve(cwd, p))
		: [path.resolve(cwd, structure.css_entry), path.resolve(cwd, structure.js_entry)];

	let refreshGlobs = null;
	if (refresh === true) {
		refreshGlobs = structure.refresh_globs
			? structure.refresh_globs
					.split("\n")
					.map((g) => g.trim())
					.filter(Boolean)
			: [];
	} else if (Array.isArray(refresh)) {
		refreshGlobs = refresh;
	}

	const https = detectTls && structure.https_enabled === true ? detectTlsCerts(cwd) : null;

	// Default ON: matches Config::DEFAULTS['svg_optimize_enabled'] = '1'.
	// `=== false` (not `!== true`) so a missing key in structure.json — e.g.
	// when the user upgraded from v3.2.x and the backend hasn't re-synced
	// `structure.json` yet — still gets optimization. Only an explicit
	// `false` (user toggled off in Settings) disables.
	const cacheFs = structure.cache_dir ? path.resolve(cwd, structure.cache_dir, "svg-optimized.json") : null;
	const svgOptimize = svgOptimizePlugin({
		enabled: structure.svg_optimize_enabled !== false,
		srcDir: assetsSourceFs,
		cachePath: cacheFs,
	});

	const plugins = [hotFilePlugin(hotFileFs), devIndexPlugin(structure.host_url)];
	if (svgOptimize) plugins.push(svgOptimize);
	plugins.push(faviconPlugin({
		srcDir: assetsSourceFs,
		outDir: path.resolve(cwd, structure.public_dir ?? "public"),
		cachePath: structure.cache_dir ? path.resolve(cwd, structure.cache_dir, "favicon.json") : null,
		siteName: structure.site_name || "",
		shortName: structure.favicon_short_name || structure.site_name || "",
		themeColor: structure.favicon_theme_color || "",
		fgColor: structure.favicon_fg_color || "",
		iconSettings: structure.favicon_icon,
	}));

	if (injectConfig) {
		const buildUrlPath = `/${(structure.build_url_path || "/dist").replace(/^\/+|\/+$/g, "")}`;

		plugins.push({
			name: "viterex",
			config(userConfig, { mode }) {
				return {
					publicDir: userConfig.publicDir ?? false,
					base: userConfig.base ?? (mode === "production" ? `${buildUrlPath}/` : "/"),
					css: {
						transformer: userConfig.css?.transformer ?? "lightningcss",
						lightningcss: userConfig.css?.lightningcss ?? {
							targets: browserslistToTargets(browserslist()),
						},
					},
					build: {
						outDir: userConfig.build?.outDir ?? outDirFs,
						assetsDir: userConfig.build?.assetsDir ?? structure.assets_sub_dir,
						emptyOutDir: userConfig.build?.emptyOutDir ?? true,
						manifest: userConfig.build?.manifest ?? true,
						cssMinify: userConfig.build?.cssMinify ?? "lightningcss",
						rollupOptions: {
							input: userConfig.build?.rollupOptions?.input ?? resolvedInputs,
						},
					},
					server: {
						host: userConfig.server?.host ?? "127.0.0.1",
						cors: userConfig.server?.cors ?? { origin: structure.host_url },
						...(https ? { https: userConfig.server?.https ?? https } : {}),
					},
					resolve: {
						alias: userConfig.resolve?.alias ?? [{ find: "@", replacement: assetsSourceFs }],
					},
				};
			},
		});

		const copyTargets = resolveCopyTargets(structure);
		if (copyTargets.length > 0) {
			// Optimize SVGs en route when the toggle is on. Other file types pass
			// through unchanged. Loader is shared with the source-tree mutator.
			if (svgOptimize) {
				for (const t of copyTargets) {
					t.transform = async (contents, filename) => {
						if (!filename.endsWith(".svg")) return contents;
						const optimize = await loadSvgo();
						if (!optimize) return contents;
						try {
							const result = optimize(
								typeof contents === "string" ? contents : contents.toString("utf8"),
								VITEREX_SVGO_CONFIG,
							);
							return result?.data || contents;
						} catch {
							return contents;
						}
					};
				}
			}
			plugins.push(viteStaticCopy({ targets: copyTargets }));
		}
	}

	if (refreshGlobs && refreshGlobs.length > 0) {
		plugins.push(liveReload(refreshGlobs));
	}

	return plugins;
}

/**
 * Tailwind 4 workaround for tailwindlabs/tailwindcss#19670.
 * Removes @tailwindcss/vite:generate:serve plugin's hotUpdate hook so a real
 * full-reload occurs instead of the partial that breaks CSS imports.
 *
 * Use only when you have @tailwindcss/vite in your plugins array.
 */
export function fixTailwindFullReload() {
	return {
		name: "fix-tailwind-full-reload",
		configResolved(config) {
			const plugin = config.plugins.find((p) => p.name === "@tailwindcss/vite:generate:serve");
			delete plugin?.hotUpdate;
		},
		// Without that hook, Tailwind's CSS is rebuilt only when a file it already scanned changes (those are its
		// watch dependencies). A NEW file (a new module, fragment, template) is no dependency yet, so the reload that
		// follows still got the cached CSS without the new file's classes. Invalidate the CSS modules on every add, so
		// the next request rebuilds and rescans.
		configureServer(server) {
			server.watcher.on("add", () => {
				for (const mod of server.moduleGraph.idToModuleMap.values()) {
					if (mod.file && /\.(css|pcss|postcss|scss|sass|less|styl)$/.test(mod.file)) {
						server.moduleGraph.invalidateModule(mod);
					}
				}
			});
		},
	};
}
