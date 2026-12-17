import { propsFor } from "prop-for-that";
import "./editor.css";
import { createBrowserAdapter, generate, loadIcon, markup, previews, recolor, sanitizeSvg } from "./engine.js";
import { iconColorApplies, toFaviconSettings } from "./settings.js";

const MIME = { svg: "image/svg+xml", png: "image/png" };

const form = document.getElementById("viterex-favicon");
if (form) init(form);

function init(form) {
	const state = JSON.parse(document.getElementById("viterex-favicon-state").textContent);
	const msg = state.msg;
	const lang = document.documentElement.lang || undefined;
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
	/** slot → counter, bumped on every choice and removal: an icon load that finishes late is dropped. */
	const revisions = new Map();
	const bump = (slot) => revisions.set(slot, (revisions.get(slot) ?? 0) + 1).get(slot);
	let busy = false;
	let queued = false;
	let loading = 1;
	let previewFailed = false;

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
		previewFailed = kind === "error" && content === msg.preview_failed;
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
		// Nothing may change under a running save: what is on screen is what was sent.
		for (const section of all(".vf-section")) section.inert = busy || (!master && section.dataset.section !== "source");
		for (const thumb of all("[data-thumb]")) {
			const slot = slots.get(thumb.dataset.thumb);
			thumb.replaceChildren(...(slot ? [image(slot.dataUrl)] : []));
		}
		for (const own of all("[data-own]")) own.toggleAttribute("data-has-icon", slots.has(own.dataset.own));
		for (const label of all("[data-file-label]")) {
			label.textContent = slots.has(label.dataset.fileLabel) ? msg.replace : msg.choose;
			const input = form.querySelector(`input[type=file][data-slot="${label.dataset.fileLabel}"]`);
			input.setAttribute("aria-label", `${input.dataset.label}: ${label.textContent}`);
		}
		form.querySelector("[data-source-name]").textContent = master?.name ?? "";
		form.querySelector("[data-source-info]").textContent = master ? [master.type.toUpperCase(), master.folder ?? msg.not_saved_yet].join(" · ") : "";
		const png = master?.type === "png";
		form.querySelector("[data-png-hint]").hidden = !png;
		fgText.readOnly = png;
		fgSwatch.disabled = png;
	}

	function ago(timestamp) {
		const seconds = Math.round(timestamp - Date.now() / 1000);
		const [unit, size] = [["day", 86400], ["hour", 3600], ["minute", 60]].find(([, span]) => Math.abs(seconds) >= span) ?? ["minute", 60];
		return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(Math.trunc(seconds / size), unit);
	}

	function renderGeneratedAt() {
		const old = Date.now() / 1000 - state.generatedAt > 30 * 86400;
		form.querySelector("[data-generated]").textContent = state.generatedAt
			? (old ? msg.generated_on : msg.generated_at).replace("{0}", old ? new Date(state.generatedAt * 1000).toLocaleDateString(lang) : ago(state.generatedAt))
			: msg.never_generated;
	}

	function renderFiles() {
		renderGeneratedAt();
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
		saveButton.disabled = busy || loading > 0 || !slots.has("favicon");
		const vals = values();
		form.elements["settings[favicon_app_title]"].placeholder = vals.favicon_short_name || state.siteName;
		if (!slots.has("favicon")) return;
		const settings = buildSettings(vals);
		const drawn = previews(masterIcon(vals), settings, adapter);
		for (const target of all("[data-preview]")) target.replaceChildren(image(svgUrl(drawn[target.dataset.preview])));
		const texts = { appTitle: settings.icon.touch.appTitle, shortName: settings.icon.webAppManifest.shortName };
		for (const target of all("[data-text]")) {
			if (target.dataset.text in texts) target.textContent = texts[target.dataset.text];
		}
		// In a REDAXO template the app-title (and theme-color) tags come from the helper, not from a hard-coded copy.
		form.querySelector("[data-markup]").value = markup(settings)
			.split("\n")
			.map((line) => (line.includes("apple-mobile-web-app-title") ? "<?= Ynamite\\ViteRex\\Favicon::metaTags() ?>" : line))
			.join("\n");
		if (previewFailed) setStatus("info", "");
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
				for (const target of all("[data-preview]")) target.replaceChildren();
				form.querySelector("[data-markup]").value = "";
				saveButton.disabled = true;
				setStatus("error", msg.preview_failed);
			}
		});
	}

	// --- Source icons --------------------------------------------------------

	async function chooseFile(slot, file) {
		if (busy) return;
		const type = file.type === MIME.svg || /\.svg$/i.test(file.name) ? "svg" : file.type === MIME.png || /\.png$/i.test(file.name) ? "png" : null;
		if (!type) return setStatus("error", msg.not_svg_or_png);
		if (file.size > state.maxSourceBytes) return setStatus("error", msg.too_large);
		const revision = bump(slot);
		loading++;
		saveButton.disabled = true;
		let upload = file;
		try {
			let bytes = new Uint8Array(await file.arrayBuffer());
			if (type === "svg") {
				// Clean before anything else touches it: exactly this text is previewed, generated from and uploaded.
				bytes = new TextEncoder().encode(sanitizeSvg(new TextDecoder().decode(bytes)));
				upload = new File([bytes], file.name, { type: MIME.svg });
			}
			let binary = "";
			for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
			const dataUrl = `data:${MIME[type]};base64,${btoa(binary)}`;
			const chosen = { type, name: file.name, dataUrl, icon: await loadIcon(dataUrl, adapter) };
			if (revisions.get(slot) !== revision) return;
			slots.set(slot, chosen);
			uploads.set(slot, upload);
			removed.delete(slot);
			setStatus("info", "");
		} catch {
			if (revisions.get(slot) === revision) setStatus("error", msg.not_svg_or_png);
		} finally {
			loading--;
			schedule();
		}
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

	const source = form.querySelector(".vf-source");
	for (const type of ["dragenter", "dragover"]) source.addEventListener(type, (event) => {
		if (!event.dataTransfer.types.includes("Files")) return;
		event.preventDefault();
		if (busy) return;
		event.dataTransfer.dropEffect = "copy";
		source.toggleAttribute("data-dragover", true);
	});
	source.addEventListener("dragleave", (event) => {
		if (!source.contains(event.relatedTarget)) source.removeAttribute("data-dragover");
	});
	source.addEventListener("drop", (event) => {
		if (!event.dataTransfer.types.includes("Files")) return;
		event.preventDefault();
		source.removeAttribute("data-dragover");
		const file = event.dataTransfer.files[0];
		if (file) chooseFile("favicon", file);
	});
	for (const type of ["dragover", "drop"]) document.addEventListener(type, (event) => {
		if (event.dataTransfer.types.includes("Files")) event.preventDefault();
	});

	form.addEventListener("click", (event) => {
		const button = event.target.closest?.("[data-remove]");
		if (!button) return;
		const slot = button.dataset.remove;
		bump(slot);
		slots.delete(slot);
		uploads.delete(slot);
		removed.add(slot);
		form.querySelector(`input[type=file][data-slot="${slot}"]`).focus();
		schedule();
	});

	document.querySelector("[data-load-backup]")?.addEventListener("click", () => {
		if (busy) return;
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
		if (busy || loading > 0 || !slots.has("favicon")) return;
		if (!form.checkValidity()) return setStatus("error", msg.invalid_settings);
		const focused = document.activeElement;
		busy = true;
		setStatus("info", msg.saving);
		try {
			render();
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
				// The form was inert since submit, so everything in these two went out with the request.
				for (const slot of uploads.keys()) Object.assign(slots.get(slot), { name: `${slot}.${slots.get(slot).type}`, folder: result.sourceFolder ?? state.sources.favicon?.folder ?? state.sourceFolder });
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
			schedule();
			requestAnimationFrame(() => {
				if (form.contains(focused)) focused.focus();
			});
		}
	});

	// --- Start ---------------------------------------------------------------

	renderFiles();
	const generatedAtInterval = setInterval(() => {
		if (!form.isConnected) return clearInterval(generatedAtInterval);
		renderGeneratedAt();
	}, 60000);
	Promise.all(
		Object.entries(state.sources).map(async ([slot, source]) => {
			const revision = revisions.get(slot);
			try {
				const icon = await loadIcon(source.dataUrl, adapter);
				if (revisions.get(slot) === revision) slots.set(slot, { ...source, icon });
			} catch (error) {
				console.error(`[viterex] ${source.name} could not be read`, error);
				if (revisions.get(slot) === revision) setStatus("error", msg.source_unreadable.replace("{0}", source.name));
			}
		}),
	).finally(() => {
		loading--;
		schedule();
	});
}
