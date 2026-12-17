import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const chrome = process.platform === "darwin"
	? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
	: "/usr/bin/google-chrome";

test("sanitizeSvg hardenings in a real XML/HTML browser parser", { skip: !existsSync(chrome) }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "viterex-sanitizer-"));
	try {
		const source = await readFile(new URL("../../assets-src/favicon/engine.js", import.meta.url), "utf8");
		const sanitizer = source.slice(source.indexOf("export function isolateSvg("), source.indexOf("/** Source icon"))
			.replaceAll("export function", "function");
		const html = `<!doctype html><pre id="result"></pre><script>
${sanitizer}
const results = [];
const check = (name, run) => {
	try { run(); results.push({ name }); }
	catch (error) { results.push({ name, error: error.message }); }
};
const assert = (condition) => { if (!condition) throw new Error("Assertion failed"); };
const svg = (content) => '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' + content + '</svg>';
const parse = (text) => new DOMParser().parseFromString(text, "image/svg+xml");
check("isolation rewrites padded href and xlink:href references", () => {
	const doc = parse(isolateSvg(svg('<path id="mark"/><use href=" #mark "/><use xlink:href=" #mark "/>'), "dark"));
	assert(doc.querySelector('path').id === 'dark-mark');
	assert(doc.querySelector('use').getAttribute('href') === '#dark-mark');
	assert(doc.querySelectorAll('use')[1].getAttributeNS('http://www.w3.org/1999/xlink', 'href') === '#dark-mark');
});
check("removes href-targeting animations in any attribute spelling", () => {
	for (const name of ['attributename', 'ATTRIBUTENAME', 'attributeName']) {
		assert(!sanitizeSvg(svg('<a href="#"><set ' + name + '="href" to="javascript:alert(1)"/><rect width="9" height="9"/></a>')).includes('javascript:'));
	}
});
check("keeps data:image links only on image elements", () => {
	const doc = parse(sanitizeSvg(svg('<a href="data:image/svg+xml,x"><image href="data:image/png;base64,AAAA"/><use href="data:image/svg+xml,x#a"/></a>')));
	assert(!doc.querySelector('a').hasAttribute('href'));
	assert(!doc.querySelector('use').hasAttribute('href'));
	assert(doc.querySelector('image').getAttribute('href').startsWith('data:image/png'));
});
check("isolation prefixes every class and stays fast on nested url( input", () => {
	const doc = parse(isolateSvg(svg('<style>.a{fill:red}</style><path class="a b"/>'), "p"));
	assert(doc.querySelector('path').getAttribute('class') === 'p-a p-b');
	const started = performance.now();
	isolateSvg(svg('<path fill="' + 'url(#'.repeat(20000) + '"/>'), "p");
	assert(performance.now() - started < 1000);
});
check("accepts 100 descendants and refuses 101", () => {
	const nested = (count) => svg('<g>'.repeat(count) + '</g>'.repeat(count));
	assert(parse(sanitizeSvg(nested(100))).querySelectorAll('g').length === 100);
	let message;
	try { sanitizeSvg(nested(101)); } catch (error) { message = error.message; }
	assert(message === "SVG is nested too deeply");
});
check("only fragment and data:image href/src attributes survive", () => {
	for (const attribute of ['href', 'xlink:href', 'src']) {
		for (const value of ['https://example.invalid/icon.svg', '/icon.png', 'icon.png', 'javascript:alert(1)', 'data:text/html,unsafe', '']) {
			const doc = parse(sanitizeSvg(svg('<image ' + attribute + '="' + value + '"/>')));
			assert(!doc.querySelector('image').hasAttribute(attribute));
		}
		for (const value of [' #local ', ' DATA:IMAGE/png;base64,AAAA ']) {
			const doc = parse(sanitizeSvg(svg('<image ' + attribute + '="' + value + '"/>')));
			assert(doc.querySelector('image').getAttribute(attribute) === value);
		}
	}
	assert(!parse(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" href="/external"/>')).documentElement.hasAttribute('href'));
});
check("removes attributes containing angle brackets but preserves plain values", () => {
	const doc = parse(sanitizeSvg(svg('<path id="safe" data-a="&lt;script" data-b="end&gt;"/>')));
	const path = doc.querySelector('path');
	assert(path.getAttribute('id') === 'safe' && !path.hasAttribute('data-a') && !path.hasAttribute('data-b'));
});
check("trims animation targets before checking href", () => {
	const doc = parse(sanitizeSvg(svg('<set attributeName=" href " to="#x"/><animate attributeName=" xlink:HREF " to="#x"/><animate attributeName="opacity" to="0"/>')));
	assert(doc.querySelectorAll('set').length === 0);
	assert(doc.querySelectorAll('animate').length === 1);
	assert(doc.querySelector('animate').getAttribute('attributeName') === 'opacity');
});
document.getElementById('result').textContent = JSON.stringify(results);
</script>`;
		const file = join(dir, "test.html");
		await writeFile(file, html);
		const result = spawnSync(chrome, [
			"--headless", "--disable-gpu", "--disable-background-networking", "--no-first-run",
			`--user-data-dir=${join(dir, "profile")}`, "--dump-dom", pathToFileURL(file).href,
		], { encoding: "utf8", timeout: 20000 });
		assert.equal(result.status, 0, result.error?.message ?? result.stderr);
		const output = result.stdout.match(/<pre id="result">(.*?)<\/pre>/s)?.[1];
		assert.ok(output, result.stdout);
		for (const { name, error } of JSON.parse(output)) {
			await t.test(name, () => assert.equal(error, undefined, error));
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
