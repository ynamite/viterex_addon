import { propsFor } from "prop-for-that";
import "./editor.css";
import { createBrowserAdapter, generate, loadIcon, markup, previews, recolor } from "./engine.js";
import { iconColorApplies, toFaviconSettings } from "./settings.js";

const MIME = { svg: "image/svg+xml", png: "image/png" };

const form = document.getElementById("viterex-favicon");
if (form) init(form);

function init(form) {
	const state = JSON.parse(document.getElementById("viterex-favicon-state").textContent);
	const msg = state.msg;
	const adapter = createBrowserAdapter();
	const all = (selector) => [...form.querySelectorAll(selector)];
	const status = form.querySelector("[data-status]");
	const saveButton = form.querySelector("[data-save]");
	const fgText = form.elements["settings[favicon_fg_color]"];
	const fgSwatch = form.querySelector('[data-color-for="favicon_fg_color"]');

	/** slot → { type, name, dataUrl, icon } for every source icon currently in play. */
	const slots = new Map();
	/** slot → File chosen since the last save. */
	const uploads = new Map();
	/** Optional slots to delete on save. */
	const removed = new Set();
	let busy = false;
	let queued = false;

	// --- Reading the form ----------------------------------------------------

	function values() {
		const result = {};
		for (const [name, value] of new FormData(form)) {
			const key = /^settings\[(\w+)\]$/.exec(name)?.[1];
			if (key && typeof value === "string") result[key] = value.trim();
		}
		return result;
	}

	function buildSettings(vals) {
		const settings = toFaviconSettings(vals, state.siteName);
		const touch = slots.get("favicon-touch");
		const manifest = slots.get("favicon-manifest");
		if (touch) settings.icon.touch.icon = touch.icon;
		if (manifest) settings.icon.webAppManifest.icon = manifest.icon;
		// "Specific" without a dark icon: preview and generate like "Regular"; the server refuses the save.
		if (settings.icon.desktop.darkIconType === "specific" && !slots.has("favicon-dark")) {
			settings.icon.desktop.darkIconType = "regular";
		}
		return settings;
	}

	function masterIcon(vals) {
		const master = slots.get("favicon");
		const dark = slots.get("favicon-dark");
		return {
			icon: iconColorApplies(master.type, vals.favicon_fg_color) ? recolor(master.icon, vals.favicon_fg_color, adapter) : master.icon,
			...(vals.favicon_dark_icon === "specific" && dark ? { darkIcon: dark.icon } : {}),
		};
	}

	// --- Drawing -------------------------------------------------------------

	// Previews are <img>, never inline SVG: a freshly chosen, not yet cleaned icon cannot run script.
	const image = (src) => Object.assign(new Image(), { src, alt: "" });
	const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

	function setStatus(kind, content) {
		status.dataset.kind = kind;
		if (Array.isArray(content)) {
			const list = document.createElement("ul");
			list.append(...content.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
			status.replaceChildren(list);
		} else {
			status.textContent = content;
		}
	}

	function renderSources() {
		const master = slots.get("favicon");
		form.dataset.hasSource = master ? "1" : "0";
		for (const section of all('.vf-section:not([data-section="source"])')) section.inert = !master;
		for (const thumb of all("[data-thumb]")) {
			const slot = slots.get(thumb.dataset.thumb);
			thumb.replaceChildren(...(slot ? [image(slot.dataUrl)] : []));
		}
		for (const own of all("[data-own]")) own.toggleAttribute("data-has-icon", slots.has(own.dataset.own));
		for (const label of all("[data-file-label]")) label.textContent = slots.has(label.dataset.fileLabel) ? msg.replace : msg.choose;
		form.querySelector("[data-source-name]").textContent = master?.name ?? "";
		const png = master?.type === "png";
		form.querySelector("[data-png-hint]").hidden = !png;
		fgText.readOnly = png;
		fgSwatch.disabled = png;
	}

	function renderFiles() {
		form.querySelector("[data-generated]").textContent = state.generatedAt
			? msg.generated_at.replace("{0}", new Date(state.generatedAt * 1000).toLocaleString())
			: msg.never_generated;
		form.querySelector("[data-files]").replaceChildren(
			...state.files.map((name) => {
				const link = Object.assign(document.createElement("a"), { href: `/${name}?t=${state.generatedAt ?? ""}`, textContent: name, target: "_blank" });
				const item = document.createElement("li");
				item.append(link);
				return item;
			}),
		);
	}

	function render() {
		renderSources();
		saveButton.disabled = busy || !slots.has("favicon");
		if (!slots.has("favicon")) return;
		const vals = values();
		const settings = buildSettings(vals);
		const drawn = previews(masterIcon(vals), settings, adapter);
		for (const target of all("[data-preview]")) target.replaceChildren(image(svgUrl(drawn[target.dataset.preview])));
		const texts = { appTitle: settings.icon.touch.appTitle, shortName: settings.icon.webAppManifest.shortName };
		for (const target of all("[data-text]")) {
			if (target.dataset.text in texts) target.textContent = texts[target.dataset.text];
		}
		// The engine puts the app title into an attribute unescaped; the box must hold valid markup to copy.
		const appTitle = settings.icon.touch.appTitle.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
		form.querySelector("[data-markup]").value = markup({ ...settings, icon: { ...settings.icon, touch: { ...settings.icon.touch, appTitle } } });
	}

	function schedule() {
		if (queued) return;
		queued = true;
		requestAnimationFrame(() => {
			queued = false;
			try {
				render();
			} catch (error) {
				console.error("[viterex] favicon preview failed", error);
			}
		});
	}

	// --- Source icons --------------------------------------------------------

	async function chooseFile(slot, file) {
		const type = file.type === MIME.svg || /\.svg$/i.test(file.name) ? "svg" : file.type === MIME.png || /\.png$/i.test(file.name) ? "png" : null;
		if (!type) return setStatus("error", msg.not_svg_or_png);
		if (file.size > state.maxSourceBytes) return setStatus("error", msg.too_large);
		try {
			const bytes = new Uint8Array(await file.arrayBuffer());
			let binary = "";
			for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
			const dataUrl = `data:${MIME[type]};base64,${btoa(binary)}`;
			slots.set(slot, { type, name: file.name, dataUrl, icon: await loadIcon(dataUrl, adapter) });
		} catch {
			return setStatus("error", msg.not_svg_or_png);
		}
		uploads.set(slot, file);
		removed.delete(slot);
		setStatus("info", "");
		schedule();
	}

	// --- Events --------------------------------------------------------------

	for (const swatch of all("[data-color-for]")) {
		const text = form.elements[`settings[${swatch.dataset.colorFor}]`];
		const sync = () => {
			if (/^#[0-9a-f]{6}$/i.test(text.value)) swatch.value = text.value;
		};
		sync();
		text.addEventListener("input", sync);
		swatch.addEventListener("input", () => {
			text.value = swatch.value;
		});
	}

	for (const row of all(".vf-range")) propsFor(row, ["range"]);

	form.addEventListener("input", schedule);

	form.addEventListener("change", (event) => {
		const input = event.target.closest?.("input[type=file][data-slot]");
		if (!input) return;
		const file = input.files[0];
		input.value = "";
		if (file) chooseFile(input.dataset.slot, file);
	});

	form.addEventListener("click", (event) => {
		const button = event.target.closest?.("[data-remove]");
		if (!button) return;
		const slot = button.dataset.remove;
		slots.delete(slot);
		uploads.delete(slot);
		removed.add(slot);
		schedule();
	});

	document.querySelector("[data-load-backup]")?.addEventListener("click", () => {
		for (const [key, value] of Object.entries(state.backup ?? {})) {
			const control = form.elements[`settings[${key}]`];
			if (!control) continue;
			control.value = value;
			(control instanceof RadioNodeList ? [...control].find((radio) => radio.checked) : control)?.dispatchEvent(new Event("input", { bubbles: true }));
		}
		schedule();
	});

	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		if (busy || !slots.has("favicon")) return;
		busy = true;
		saveButton.disabled = true;
		setStatus("info", msg.saving);
		try {
			const vals = values();
			const files = await generate(masterIcon(vals), buildSettings(vals), adapter);
			const body = new FormData();
			for (const [key, value] of Object.entries(vals)) body.append(`settings[${key}]`, value);
			for (const [slot, file] of uploads) body.append(`source[${slot}]`, file, file.name);
			for (const slot of removed) body.append("remove[]", slot);
			for (const [name, blob] of Object.entries(files)) body.append("generated[]", blob, name);
			const response = await fetch(state.saveUrl, { method: "POST", body, credentials: "same-origin", headers: { Accept: "application/json" } });
			const result = await response.json().catch(() => null);
			if (result?.ok) {
				uploads.clear();
				removed.clear();
				state.generatedAt = result.generatedAt;
				state.files = Object.keys(files);
				renderFiles();
				setStatus("ok", msg.saved);
			} else if (Array.isArray(result?.errors)) {
				setStatus("error", result.errors);
			} else {
				// Not our JSON: REDAXO answered with a login page or a CSRF error. The form keeps its state.
				setStatus("error", msg.session_expired);
			}
		} catch (error) {
			setStatus("error", `${msg.save_failed} ${error.message}`);
		} finally {
			busy = false;
			saveButton.disabled = !slots.has("favicon");
		}
	});

	// --- Start ---------------------------------------------------------------

	renderFiles();
	Promise.all(
		Object.entries(state.sources).map(async ([slot, source]) => {
			try {
				slots.set(slot, { ...source, icon: await loadIcon(source.dataUrl, adapter) });
			} catch (error) {
				console.error(`[viterex] ${source.name} could not be read`, error);
			}
		}),
	).then(schedule);
}
