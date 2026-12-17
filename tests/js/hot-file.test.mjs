// Run: VITEREX_NODE_MODULES=/path/to/project/node_modules node --test tests/js/hot-file.test.mjs
// Starts real Vite dev servers on throwaway projects to pin .vite-hot ownership.
// Vite bundles the config, so the plugin's imports resolve from the project: point
// VITEREX_NODE_MODULES at a ViteRex project's node_modules (stub dependencies installed).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const modules = process.env.VITEREX_NODE_MODULES;
const vite = modules && path.join(modules, ".bin/vite");
const skip = !modules && "set VITEREX_NODE_MODULES to a ViteRex project's node_modules";
const plugin = path.join(root, "assets/viterex-vite-plugin.js");
const children = new Set();

after(() => {
	for (const child of children) child.kill("SIGKILL");
});

function project(port) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viterex-hot-"));
	fs.symlinkSync(modules, path.join(dir, "node_modules"));
	fs.mkdirSync(path.join(dir, "var/data/addons/viterex_addon"), { recursive: true });
	fs.writeFileSync(
		path.join(dir, "var/data/addons/viterex_addon/structure.json"),
		JSON.stringify({
			hot_file: ".vite-hot",
			css_entry: "style.css",
			js_entry: "main.js",
			assets_source_dir: "src",
			svg_optimize_enabled: false,
		}),
	);
	fs.writeFileSync(
		path.join(dir, "vite.config.mjs"),
		`import viterex from ${JSON.stringify(plugin)};\nexport default { plugins: [viterex()], server: { host: "127.0.0.1", port: ${port} } };\n`,
	);
	return { dir, hot: path.join(dir, ".vite-hot") };
}

function read(file) {
	return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
}

async function waitFor(check, label) {
	for (let i = 0; i < 100; i++) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	assert.fail(`timed out: ${label}`);
}

async function start(dir) {
	const child = spawn(vite, ["--config", "vite.config.mjs"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
	children.add(child);
	let log = "";
	child.stdout.on("data", (chunk) => (log += chunk));
	child.stderr.on("data", (chunk) => (log += chunk));
	await waitFor(() => /http:\/\/127\.0\.0\.1:\d+/.test(log), "server ready");
	const url = log.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
	// the hot file is settled once the listening handler has finished
	await new Promise((resolve) => setTimeout(resolve, 700));
	return { child, url, log: () => log };
}

async function stop({ child }, signal = "SIGINT") {
	const exited = new Promise((resolve) => child.once("exit", resolve));
	child.kill(signal);
	await exited;
	children.delete(child);
}

const alive = async (url) => {
	try {
		return (await fetch(`${url}/@vite/client`, { signal: AbortSignal.timeout(1000) })).ok;
	} catch {
		return false;
	}
};

test("a second dev server of the same project exits and leaves the hot file alone", { skip }, async () => {
	const { dir, hot } = project(5391);
	const a = await start(dir);
	assert.equal(read(hot), a.url);
	const b = spawn(vite, ["--config", "vite.config.mjs"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
	children.add(b);
	let log = "";
	b.stdout.on("data", (chunk) => (log += chunk));
	b.stderr.on("data", (chunk) => (log += chunk));
	const code = await new Promise((resolve) => b.once("exit", resolve));
	children.delete(b);
	assert.equal(code, 1, "second server must exit");
	assert.match(log, /(?:already runs at|Found another Vite dev process for this project at) http:\/\/127\.0\.0\.1:5391/);
	assert.equal(read(hot), a.url, "second server must neither overwrite nor delete the live server's hot file");
	assert.ok(await alive(a.url));
	await stop(a);
	assert.equal(read(hot), null, "owner removes the hot file on exit");
});

test("a stale hot file from a killed server is replaced", { skip }, async () => {
	const { dir, hot } = project(5395);
	const dead = await start(dir);
	await stop(dead, "SIGKILL");
	assert.equal(read(hot), dead.url, "SIGKILL leaves the hot file behind");
	const fresh = await start(dir);
	assert.equal(read(hot), fresh.url);
	await stop(fresh);
});

test("a hot file pointing at another project's live server is replaced", { skip }, async () => {
	const other = project(5398);
	const foreign = await start(other.dir);
	const { dir, hot } = project(5398);
	fs.writeFileSync(hot, foreign.url);
	const own = await start(dir);
	assert.equal(read(hot), own.url, "a live server of another project is not this project's owner");
	await stop(own);
	await stop(foreign);
});

test("a config restart keeps the hot file pointing at the live server", { skip }, async () => {
	const { dir, hot } = project(5401);
	const server = await start(dir);
	fs.appendFileSync(path.join(dir, "vite.config.mjs"), "// restart\n");
	await waitFor(() => server.log().includes("server restarted"), "server restart");
	await waitFor(async () => read(hot) === server.url && (await alive(server.url)), "restarted server owns the hot file");
	await stop(server);
	assert.equal(read(hot), null);
});
