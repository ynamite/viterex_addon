import "./buffer-global.js";
import {
	dataUrlToSvg,
	generateFaviconFiles,
	stringToSvg,
	whitenFullyTransparentPixels,
} from "@realfavicongenerator/generate-favicon";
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
		return stringToSvg(await (await fetch(dataUrl)).text(), adapter);
	}
	return dataUrlToSvg(dataUrl, adapter);
}

/** The seven favicon files, each as a Blob keyed by file name. */
export async function generate(master, settings, adapter) {
	const files = await generateFaviconFiles(master, settings, adapter);
	return Object.fromEntries(Object.entries(files).map(([name, content]) => [name, content instanceof Blob ? content : new Blob([content])]));
}
