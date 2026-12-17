import "./buffer-global.js";
import {
	dataUrlToSvg,
	generateFaviconFiles,
	generateFaviconHtml,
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

/** Source icon (data URL, SVG or bitmap) → svg.js document the engine works on. */
export async function loadIcon(dataUrl, adapter) {
	if (dataUrl.startsWith("data:image/svg+xml")) {
		const comma = dataUrl.indexOf(",");
		const data = dataUrl.slice(comma + 1);
		const svg = dataUrl.slice(0, comma).includes(";base64")
			? new TextDecoder().decode(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)))
			: decodeURIComponent(data);
		return stringToSvg(svg, adapter);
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

export function markup(settings) {
	return generateFaviconHtml(settings).markups.join("\n");
}
