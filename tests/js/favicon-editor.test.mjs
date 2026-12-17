import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { toFaviconSettings, iconColorApplies } from "../../assets-src/favicon/settings.js";

const source = (await readFile(new URL("../../assets-src/favicon/editor.js", import.meta.url), "utf8")).replace(/^import .*;\n/gm, "");
const deferred = () => {
	let resolve, reject;
	const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
	return { promise, resolve, reject };
};

function editor(sources = {}) {
	const nodes = new Map(), handlers = new Map(), frames = [], loads = [], requests = [];
	const fields = { favicon_fg_color: "", favicon_app_title: "", favicon_short_name: "" };
	const sections = [{ dataset: { section: "source" } }, { dataset: { section: "desktop" } }];
	const document = node();
	Object.assign(document, { documentElement: { lang: "en-GB" }, activeElement: null });
	function node() {
		const listeners = new Map();
		return {
			dataset: {}, value: "", textContent: "", children: [],
			addEventListener: (name, handler) => listeners.set(name, handler),
			emit: (name, event) => listeners.get(name)?.(event),
			append(...children) { this.children.push(...children); },
			replaceChildren(...children) { this.children = children; },
			setAttribute(name, value) { this[name] = value; },
			removeAttribute(name) { delete this[name]; },
			toggleAttribute(name, value) { if (value) this[name] = ""; else delete this[name]; },
			contains: (target) => target?.inside === true,
			focus() { if (!sections[1].inert) document.activeElement = this; },
		};
	}
	const get = (selector) => {
		if (!nodes.has(selector)) nodes.set(selector, node());
		return nodes.get(selector);
	};
	const slots = ["favicon", "favicon-dark", "favicon-touch", "favicon-manifest"];
	const labels = slots.map((slot) => Object.assign(node(), { dataset: { fileLabel: slot } }));
	for (const slot of slots) get(`input[type=file][data-slot="${slot}"]`).dataset = { label: slot, slot };
	const elements = Object.fromEntries(Object.keys(fields).map((key) => [`settings[${key}]`, Object.assign(node(), { value: fields[key] })]));
	const form = {
		dataset: {}, elements, valid: true, isConnected: true,
		querySelector: get,
		querySelectorAll: (selector) => ({ ".vf-section": sections, "[data-file-label]": labels, "[data-preview]": [get("preview")] })[selector] ?? [],
		addEventListener: (name, handler) => handlers.set(name, handler),
		checkValidity() { return this.valid; },
		contains: (target) => Object.values(elements).includes(target),
	};
	const msg = { choose: "Choose", replace: "Replace", preview_failed: "Preview failed", invalid_settings: "Invalid settings", generated_at: "Generated {0}", generated_on: "Generated on {0}", saved: "Saved", not_svg_or_png: "Invalid image", not_saved_yet: "not saved" };
	const state = { sources, msg, slots, siteName: "Site", files: [], maxSourceBytes: 1048576, sourceFolder: "primary/img", generatedAt: null };
	document.getElementById = (id) => id === "viterex-favicon" ? form : { textContent: JSON.stringify(state) };
	document.querySelector = () => null;
	document.createElement = node;
	let interval, intervalCleared = false, previewError = false, now = Date.now(), sourceFolder = "fallback/img";
	class FormData {
		constructor(input) { this.entries = input ? Object.entries(elements).map(([key, field]) => [key, field.value]) : []; }
		append(...entry) { this.entries.push(entry); }
		[Symbol.iterator]() { return this.entries[Symbol.iterator](); }
	}
	runInNewContext(source, {
		document, FormData, File, Uint8Array, TextEncoder, TextDecoder, btoa, Intl, toFaviconSettings, iconColorApplies,
		sanitizeSvg: (text) => text,
		Date: class extends Date { static now() { return now; } },
		Image: class {}, propsFor: () => {}, createBrowserAdapter: () => ({}),
		requestAnimationFrame: (callback) => frames.push(callback),
		setInterval: (callback, delay) => { assert.equal(delay, 60000); interval = callback; return 42; },
		clearInterval: (id) => { assert.equal(id, 42); intervalCleared = true; },
		loadIcon: (url, adapter, prefix) => { const load = deferred(); loads.push({ ...load, url, prefix }); return load.promise; },
		previews: () => { if (previewError) throw new Error("broken preview"); return {}; },
		console: { error() {} },
		generate: async () => { document.activeElement = null; return { "favicon.ico": "blob" }; },
		fetch: async (url, options) => { requests.push(options); return { json: async () => ({ ok: true, generatedAt: now / 1000, sourceFolder }) }; },
	});
	return {
		form, document, elements, loads, requests, get, sections,
		emit: (name, event = {}) => handlers.get(name)({ preventDefault() {}, ...event }),
		async flush() { await new Promise(setImmediate); while (frames.length) frames.shift()(); },
		previewError(value) { previewError = value; },
		sourceFolder(value) { sourceFolder = value; },
		tick(value) { now = value; interval(); },
		intervalCleared: () => intervalCleared,
	};
}

const stored = { name: "favicon.svg", type: "svg", dataUrl: "stored", folder: "primary/img" };
const png = { name: "chosen.png", type: "image/png", size: 1, arrayBuffer: async () => new ArrayBuffer(1) };

test("only the dark slot is isolated on startup and file choice; uploaded sources stay unprefixed", async () => {
	const slots = ["favicon", "favicon-dark", "favicon-touch", "favicon-manifest"];
	const e = editor(Object.fromEntries(slots.map((slot) => [slot, stored])));
	assert.deepEqual(e.loads.map(({ prefix }) => prefix), [undefined, "dark", undefined, undefined]);
	for (const load of e.loads) load.resolve({});
	await e.flush();
	const svg = '<svg xmlns="http://www.w3.org/2000/svg"><style>.cls-1{fill:red}</style><path id="x" class="cls-1"/></svg>';
	for (const slot of slots) {
		const input = e.get(`input[type=file][data-slot="${slot}"]`);
		input.files = [new File([svg], "chosen.svg", { type: "image/svg+xml" })];
		e.emit("change", { target: { closest: () => input } });
		await e.flush();
		const load = e.loads.at(-1);
		assert.equal(load.prefix, slot === "favicon-dark" ? "dark" : undefined);
		assert.equal(Buffer.from(load.url.split(",")[1], "base64").toString(), svg);
		load.resolve({});
		await e.flush();
	}
	await e.emit("submit");
	await e.flush();
	const uploads = e.requests[0].body.entries.filter(([key]) => key.startsWith("source["));
	assert.equal(uploads.length, slots.length);
	for (const [, file] of uploads) assert.equal(await file.text(), svg);
});

test("Save waits for startup and chosen loads, including stale choices; drop shares upload handling", async () => {
	const e = editor({ favicon: stored, "favicon-dark": stored });
	e.loads[0].resolve({});
	await e.flush();
	await e.emit("submit");
	assert.equal(e.requests.length, 0);
	e.loads[1].resolve({});
	await e.flush();
	assert.equal(e.get("[data-save]").disabled, false);
	assert.equal(e.get('input[type=file][data-slot="favicon"]')["aria-label"], "favicon: Replace");
	const bar = e.get(".vf-source");
	bar.emit("dragover", { preventDefault() {}, dataTransfer: { types: ["Files"] } });
	assert.equal(bar["data-dragover"], "");
	bar.emit("drop", { preventDefault() {}, dataTransfer: { types: ["Files"], files: [png] } });
	await e.flush();
	assert.equal(bar["data-dragover"], undefined);
	assert.equal(e.get("[data-save]").disabled, true);
	await e.emit("submit");
	assert.equal(e.requests.length, 0);
	const input = e.get('input[type=file][data-slot="favicon"]');
	input.files = [png];
	e.emit("change", { target: { closest: () => input } });
	await e.flush();
	e.loads[3].resolve({});
	await e.flush();
	assert.equal(e.get("[data-save]").disabled, true);
	e.loads[2].resolve({});
	await e.flush();
	assert.equal(e.get("[data-save]").disabled, false);
	await e.emit("submit");
	await e.flush();
	assert.match(e.get("[data-source-info]").textContent, /fallback\/img/);
	assert.ok(e.requests[0].body.entries.some(([key]) => key === "source[favicon]"));
});

test("preview recovery clears its error without clearing other errors", async () => {
	const e = editor({ favicon: stored });
	e.loads[0].resolve({});
	await e.flush();
	e.previewError(true);
	e.emit("input");
	await e.flush();
	assert.equal(e.get("[data-status]").textContent, "Preview failed");
	assert.equal(e.get("[data-save]").disabled, true);
	e.previewError(false);
	e.emit("input");
	await e.flush();
	assert.equal(e.get("[data-status]").textContent, "");
	assert.equal(e.get("[data-save]").disabled, false);
	e.form.valid = false;
	await e.emit("submit");
	e.emit("input");
	await e.flush();
	assert.equal(e.requests.length, 0);
	assert.equal(e.get("[data-status]").textContent, "Invalid settings");
});

test("failed choices release Save; older responses keep the existing source folder fallback", async () => {
	const e = editor({ favicon: stored });
	e.loads[0].resolve({});
	await e.flush();
	const input = e.get('input[type=file][data-slot="favicon"]');
	input.files = [png];
	e.emit("change", { target: { closest: () => input } });
	await e.flush();
	e.loads[1].reject(new Error("decode failed"));
	await e.flush();
	assert.equal(e.get("[data-save]").disabled, false);
	assert.equal(e.get("[data-status]").textContent, "Invalid image");
	e.emit("change", { target: { closest: () => input } });
	await e.flush();
	e.loads[2].resolve({});
	await e.flush();
	e.sourceFolder(undefined);
	await e.emit("submit");
	await e.flush();
	assert.match(e.get("[data-source-info]").textContent, /primary\/img/);
});

test("save restores focus after unlocking and follows the short name in the placeholder", async () => {
	const e = editor({ favicon: stored });
	e.loads[0].resolve({});
	await e.flush();
	const shortName = e.elements["settings[favicon_short_name]"];
	shortName.value = "Short";
	e.emit("input");
	await e.flush();
	assert.equal(e.elements["settings[favicon_app_title]"].placeholder, "Short");
	shortName.focus = () => { assert.equal(e.sections[1].inert, false); e.document.activeElement = shortName; };
	e.document.activeElement = shortName;
	await e.emit("submit");
	await e.flush();
	assert.equal(e.document.activeElement, shortName);
	assert.equal(e.sections[1].inert, false);
});

test("the minute timer refreshes relative time and switches to a localized date after 30 days", async () => {
	const e = editor({ favicon: stored });
	e.loads[0].resolve({});
	await e.flush();
	await e.emit("submit");
	const saved = Date.now();
	e.tick(saved + 2 * 60000);
	assert.equal(e.get("[data-generated]").textContent, "Generated 2 minutes ago");
	e.tick(saved + 31 * 86400000);
	assert.match(e.get("[data-generated]").textContent, /^Generated on \d{2}\/\d{2}\/\d{4}$/);
	const text = e.get("[data-generated]").textContent;
	e.form.isConnected = false;
	e.tick(saved + 60 * 86400000);
	assert.equal(e.intervalCleared(), true);
	assert.equal(e.get("[data-generated]").textContent, text);
});

test("file drags prevent navigation everywhere while text drops keep their default behavior", async () => {
	const e = editor();
	await e.flush();
	const bar = e.get(".vf-source");
	for (const target of [bar, e.document]) {
		for (const type of ["dragover", "drop"]) {
			let prevented = false;
			target.emit(type, { preventDefault() { prevented = true; }, dataTransfer: { types: ["text/plain"], files: [png] } });
			assert.equal(prevented, false);
			assert.equal(e.loads.length, 0);
			target.emit(type, { preventDefault() { prevented = true; }, dataTransfer: { types: ["Files"], files: [] } });
			assert.equal(prevented, true);
		}
	}
	const locked = editor({ favicon: stored });
	locked.loads[0].resolve({});
	await locked.flush();
	const saving = locked.emit("submit");
	assert.equal(locked.sections[0].inert, true);
	for (const target of [locked.get(".vf-source"), locked.document]) {
		let prevented = false;
		target.emit("drop", { preventDefault() { prevented = true; }, dataTransfer: { types: ["Files"], files: [png] } });
		assert.equal(prevented, true);
	}
	assert.equal(locked.loads.length, 1);
	await saving;
});

test("document drop guard leaves file inputs and detached editors alone", async () => {
	const e = editor();
	await e.flush();
	for (const type of ["dragover", "drop"]) {
		const input = { closest: (selector) => selector === "input[type=file]" ? input : null };
		for (const target of [undefined, input, { closest: (selector) => input.closest(selector) }]) {
			for (const connected of [true, false]) {
				e.form.isConnected = connected;
				let prevented = false;
				e.document.emit(type, { target, preventDefault() { prevented = true; }, dataTransfer: { types: ["Files"] } });
				assert.equal(prevented, connected && target === undefined);
			}
		}
	}
});
