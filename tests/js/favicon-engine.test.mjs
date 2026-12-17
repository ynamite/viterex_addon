import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../../assets-src/favicon/engine.js", import.meta.url), "utf8");
// Isolate decoding and size validation from the browser-only SVG parser and engine.
const seam = source.slice(source.indexOf("export async function loadIcon("), source.indexOf("/** The seven"))
	+ source.slice(source.indexOf("export function recolor("), source.indexOf("export function previews("));
const { loadIcon, recolor } = runInNewContext(seam.replaceAll("export ", "") + "; ({ loadIcon, recolor });", {
	TextDecoder, Uint8Array, atob,
	sanitizeSvg: (text) => text,
	stringToSvg: (text) => text,
	dataUrlToSvg: (url) => url,
});

test("SVG data URLs accept mixed-case base64 and preserve UTF-8", async () => {
	const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>Grüezi</text></svg>';
	assert.equal(await loadIcon(`data:image/svg+xml;BaSe64,${Buffer.from(svg).toString("base64")}`), svg);
});

test("SVG data URLs decode valid escapes and keep malformed payloads as raw text", async () => {
	for (const svg of ['<svg width="100%"/>', '<svg><text>%E0%A4%A</text></svg>']) {
		assert.equal(await loadIcon(`data:image/svg+xml,${svg}`), svg);
		assert.equal(await loadIcon(`data:image/svg+xml,${encodeURIComponent(svg)}`), svg);
	}
	assert.equal(await loadIcon("data:image/png;base64,abc"), "data:image/png;base64,abc");
});

test("loadIcon isolates only prefixed SVGs, after sanitizing and before engine parsing", async () => {
	const adapter = {};
	const calls = [];
	const { loadIcon } = runInNewContext(seam.replaceAll("export ", "") + "; ({ loadIcon });", {
		sanitizeSvg: (text) => { calls.push(["sanitize", text]); return "clean"; },
		isolateSvg: (text, prefix) => { calls.push(["isolate", text, prefix]); return "isolated"; },
		stringToSvg: (text, value) => { assert.equal(value, adapter); return text; },
		dataUrlToSvg: (url) => url,
	});
	assert.equal(await loadIcon("data:image/svg+xml,source", adapter, "dark"), "isolated");
	assert.deepEqual(calls, [["sanitize", "source"], ["isolate", "clean", "dark"]]);
	calls.length = 0;
	assert.equal(await loadIcon("data:image/svg+xml,source", adapter), "clean");
	assert.deepEqual(calls, [["sanitize", "source"]]);
	calls.length = 0;
	assert.equal(await loadIcon("data:image/png;base64,abc", adapter, "dark"), "data:image/png;base64,abc");
	assert.deepEqual(calls, []);
});

test("recolor rejects absent, zero, negative and non-finite SVG sizes before drawing", () => {
	for (const [width, height] of [[0, 0], [24, 0], [-1, 24], [Infinity, 24], [undefined, undefined]]) {
		const icon = { attr: () => "100%", viewbox: () => ({ width, height }) };
		assert.throws(() => recolor(icon, "#ffffff", { createSvg: () => assert.fail("must not draw") }), /SVG has no size/);
	}
});

test("recolor uses positive dimensions or falls back to the viewBox", () => {
	for (const [attributes, box, expected] of [
		[{ width: "32px", height: "16px" }, { width: 0, height: 0 }, [32, 16]],
		[{ width: "100%" }, { width: 48, height: 24 }, [48, 24]],
	]) {
		const icon = { attr: (key) => attributes[key], viewbox: () => box };
		const adapter = { createSvg: () => ({ size(width, height) { assert.deepEqual([width, height], expected); throw new Error("size accepted"); } }) };
		assert.throws(() => recolor(icon, "#ffffff", adapter), /size accepted/);
	}
});
