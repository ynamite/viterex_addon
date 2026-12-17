import "./buffer-global.js";
import {
	dataUrlToSvg,
	generateFaviconFiles,
	stringToSvg,
	whitenFullyTransparentPixels,
} from "@realfavicongenerator/generate-favicon";
import { getAppliedDarkIcon } from "@realfavicongenerator/generate-favicon/dist/icon/desktop.js";
import { transformSvg } from "@realfavicongenerator/generate-favicon/dist/icon/helper.js";
import { SVG } from "@svgdotjs/svg.js";

function loadImage(url) {
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => reject(new Error("Image could not be decoded"));
		image.src = url;
	});
}

function draw(image, width, height) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	context.drawImage(image, 0, 0, width, height);
	return { canvas, context };
}

/**
 * Canvas counterpart of @realfavicongenerator/image-adapter-node (sharp + svgdom).
 */
export function createBrowserAdapter() {
	return {
		createSvg: () => SVG(),
		async convertSvgToPng(svg) {
			const url = URL.createObjectURL(new Blob([svg.svg()], { type: "image/svg+xml" }));
			try {
				const image = await loadImage(url);
				const width = Number(svg.width()) || image.naturalWidth;
				const height = Number(svg.height()) || image.naturalHeight;
				const { canvas, context } = draw(image, width, height);
				const pixels = context.getImageData(0, 0, width, height);
				whitenFullyTransparentPixels(pixels.data);
				context.putImageData(pixels, 0, 0);
				const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
				if (!blob) throw new Error("PNG encoding failed");
				return Buffer.from(await blob.arrayBuffer());
			} finally {
				URL.revokeObjectURL(url);
			}
		},
		async getImageSize(dataUrl) {
			const image = await loadImage(dataUrl);
			return { width: image.naturalWidth, height: image.naturalHeight };
		},
		async getImageData(dataUrl, widthHeight) {
			const image = await loadImage(dataUrl);
			const { context } = draw(image, widthHeight, widthHeight);
			return Buffer.from(context.getImageData(0, 0, widthHeight, widthHeight).data.buffer);
		},
	};
}

/** Scope a separately loaded icon before the engine merges it with the regular icon. */
export function isolateSvg(text, prefix) {
	const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
	const root = parsed.documentElement;
	if (root.namespaceURI !== SVG_NAMESPACE || root.localName !== "svg" || parsed.querySelector("parsererror")) {
		throw new Error("Not an SVG image");
	}
	const elements = [root, ...root.querySelectorAll("*")];
	const ids = new Map(elements.filter((element) => element.hasAttribute("id"))
		.map((element) => [element.getAttribute("id"), `${prefix}-${element.getAttribute("id")}`]));
	const rewriteUrls = (value) => value.replace(/\burl\(\s*(["']?)#([^\s"'()]+)\1\s*\)/gi,
		(match, quote, id) => ids.has(id) ? `url(${quote}#${ids.get(id)}${quote})` : match);
	const unescape = (name) => name.replace(/\\([0-9a-f]{1,6}\s?|[^\r\n\f])/gi,
		(_, escape) => /^[0-9a-f]/i.test(escape) ? String.fromCodePoint(parseInt(escape, 16) || 0xfffd) : escape);
	const rewriteRules = (rules) => {
		for (const rule of rules) {
			if (rule.selectorText !== undefined) {
				rule.selectorText = rule.selectorText.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|([.#])((?:\\[0-9a-f]{1,6}\s?|\\[^\r\n\f]|[-\w\u0080-\uFFFF])+)/g,
					(match, marker, token) => {
						if (!marker) return match;
						const name = unescape(token);
						const renamed = marker === "." ? `${prefix}-${name}` : ids.get(name);
						return renamed === undefined ? match : marker + CSS.escape(renamed);
					});
			}
			if (rule.cssRules) rewriteRules(rule.cssRules);
		}
	};
	for (const style of root.querySelectorAll("style")) {
		// Detached CSSOM separates selectors from declarations, including hex colours and decimal values.
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(rewriteUrls(style.textContent));
		rewriteRules(sheet.cssRules);
		style.textContent = [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
	}
	for (const element of elements) {
		if (element.hasAttribute("id")) element.setAttribute("id", ids.get(element.getAttribute("id")));
		if (element.hasAttribute("class")) {
			element.setAttribute("class", element.getAttribute("class").replace(/\S+/g,
				(name) => `${prefix}-${name}`));
		}
		for (const attribute of element.attributes) {
			const value = attribute.value.trim();
			const id = value.slice(1);
			attribute.value = attribute.localName === "href" && value.startsWith("#") && ids.has(id)
				? `#${ids.get(id)}` : rewriteUrls(attribute.value);
		}
	}
	return new XMLSerializer().serializeToString(root);
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/**
 * SVG text with everything removed that could run script. Must run before the engine sees the text: its
 * stringToSvg() parses with innerHTML (HTML parser) inside the backend document, where an <img onerror> would fire.
 *
 * Two parsers read this text, so two passes:
 * 1. DOMParser in XML mode (runs nothing, loads nothing): drop script, foreignObject, elements outside the SVG
 *    namespace, animations that target href (after trimming attributeName), on* attributes and attributes containing
 *    < or >. href/src attributes may only link to # fragments or data:image URLs. Refuse nesting deeper than
 *    100 elements below the root. Comments and processing
 *    instructions go too and CDATA becomes plain text: all three are harmless XML, but the HTML parser ends
 *    `<!-->` and `<?x >` at the first `>` and reads the rest as markup. Serializing the root drops the DOCTYPE.
 * 2. The result is parsed once the way the engine will parse it, in an inert document (no script, no loading).
 *    Anything that comes out as a non-SVG element or carries an on* attribute means the two parsers disagree
 *    about this file, and it is refused.
 */
export function sanitizeSvg(text) {
	const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
	const root = parsed.documentElement;
	if (root.namespaceURI !== SVG_NAMESPACE || root.localName !== "svg" || parsed.querySelector("parsererror")) {
		throw new Error("Not an SVG image");
	}
	for (const element of root.querySelectorAll("*")) {
		let depth = 0;
		for (let parent = element; parent !== root; parent = parent.parentElement) {
			if (++depth > 100) throw new Error("SVG is nested too deeply");
		}
	}
	const walker = parsed.createTreeWalker(root, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_PROCESSING_INSTRUCTION | NodeFilter.SHOW_CDATA_SECTION);
	const inert = [];
	while (walker.nextNode()) inert.push(walker.currentNode);
	for (const node of inert) {
		if (node.nodeType === Node.CDATA_SECTION_NODE) node.replaceWith(parsed.createTextNode(node.data));
		else node.remove();
	}
	for (const element of [root, ...root.querySelectorAll("*")]) {
		const name = element.localName.toLowerCase();
		// Any spelling counts: the engine's HTML parse turns `attributename` back into a live attributeName.
		const animatesLink = /^(set|animate)/.test(name)
			&& [...element.attributes].some((attribute) => attribute.localName.toLowerCase() === "attributename" && /href$/i.test(attribute.value.trim()));
		if (element !== root && (element.namespaceURI !== SVG_NAMESPACE || name === "script" || name === "foreignobject" || animatesLink)) {
			element.remove();
			continue;
		}
		for (const attribute of [...element.attributes]) {
			const attributeName = attribute.localName.toLowerCase();
			const value = attribute.value.trim();
			// Embedded images only on image elements: a data: document behind <a> or <use> is a page, not a picture.
			const embeddedImage = /^(fe)?image$/.test(name) && /^data:image\//i.test(value);
			const externalLink = (attributeName === "href" || attributeName === "src") && !value.startsWith("#") && !embeddedImage;
			if (attributeName.startsWith("on") || externalLink || /[<>]/.test(attribute.value)) element.removeAttributeNode(attribute);
		}
	}
	const clean = new XMLSerializer().serializeToString(root);

	const probe = document.implementation.createHTMLDocument("").createElementNS(SVG_NAMESPACE, "svg");
	probe.innerHTML = clean;
	for (const element of probe.querySelectorAll("*")) {
		if (element.namespaceURI !== SVG_NAMESPACE || [...element.attributes].some((attribute) => attribute.name.toLowerCase().startsWith("on"))) {
			throw new Error("SVG contains markup that is not plain SVG");
		}
	}
	return clean;
}

/** Source icon (data URL, SVG or bitmap) → svg.js document the engine works on. SVG is sanitized first. */
export async function loadIcon(dataUrl, adapter, prefix) {
	if (dataUrl.startsWith("data:image/svg+xml")) {
		const comma = dataUrl.indexOf(",");
		const data = dataUrl.slice(comma + 1);
		let svg;
		if (/;base64/i.test(dataUrl.slice(0, comma))) {
			svg = new TextDecoder().decode(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)));
		} else {
			try {
				svg = decodeURIComponent(data);
			} catch {
				svg = data;
			}
		}
		const clean = sanitizeSvg(svg);
		return stringToSvg(prefix ? isolateSvg(clean, prefix) : clean, adapter);
	}
	return dataUrlToSvg(dataUrl, adapter);
}

/** The seven favicon files, each as a Blob keyed by file name. */
export async function generate(master, settings, adapter) {
	const files = await generateFaviconFiles(master, settings, adapter);
	return Object.fromEntries(Object.entries(files).map(([name, content]) => [name, content instanceof Blob ? content : new Blob([content])]));
}

export function recolor(icon, hex, adapter) {
	// Raw width/height may be "512px", "100%" or missing: use numbers, else the viewBox.
	const box = icon.viewbox();
	const size = (value, fallback) => {
		const number = String(value).endsWith("%") ? Number.NaN : Number.parseFloat(value);
		return Number.isFinite(number) && number > 0 ? number : fallback;
	};
	const width = size(icon.attr("width"), box.width);
	const height = size(icon.attr("height"), box.height);
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error("SVG has no size");
	const colored = adapter.createSvg().size(width, height).viewbox(0, 0, width, height);
	// Color the rendered alpha to preserve masks/clip paths and override all source paints.
	const filter = colored.defs().element("filter").attr({ filterUnits: "userSpaceOnUse", x: 0, y: 0, width, height });
	filter.element("feFlood").attr("flood-color", hex);
	filter.element("feComposite").attr({ in2: "SourceGraphic", operator: "in" });
	colored.group().add(icon.clone(true, false).size(width, height)).css("filter", `url(#${filter.id()})`);
	return colored;
}

export function previews(master, settings, adapter) {
	const { desktop, touch, webAppManifest } = settings.icon;
	const regular = transformSvg(master.icon, desktop.regularIconTransformation, adapter, 128).svg();
	const { darkIcon, darkIconTransformation } = getAppliedDarkIcon(master, desktop);
	return {
		desktop: regular,
		desktopDark: desktop.darkIconType === "none" ? regular : transformSvg(darkIcon, darkIconTransformation, adapter, 128).svg(),
		touch: transformSvg(touch.icon ?? master.icon, touch.transformation, adapter, 180).svg(),
		manifest: transformSvg(webAppManifest.icon ?? master.icon, webAppManifest.transformation, adapter, 512).svg(),
	};
}

