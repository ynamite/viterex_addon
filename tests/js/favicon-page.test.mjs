import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

test("page skips oversized sources before reading bytes, but includes sources at the size limit", async () => {
	const dir = await mkdtemp(join(tmpdir(), "viterex-page-"));
	try {
		await writeFile(join(dir, "favicon.svg"), Buffer.alloc(1048577));
		await writeFile(join(dir, "favicon-dark.png"), Buffer.alloc(1048576));
		// Exercise the page's source-loading block without a REDAXO backend bootstrap.
		const result = spawnSync("php", ["-r", `
			require 'vendor/autoload.php';
			class rex_file {
				public static array $read = [];
				public static function get(string $path): string {
					self::$read[] = basename($path);
					return file_get_contents($path);
				}
			}
			class rex_path { public static function base(): string { return sys_get_temp_dir(); } }
			function rex_escape(string $value): string { return htmlspecialchars($value); }
			$dirs = [$argv[1] . '/'];
			$l = static fn(string $key): string => $key;
			$page = file_get_contents('pages/favicon.php');
			$start = strpos($page, '$sources = [];');
			eval('use Ynamite\\ViteRex\\FaviconStore; use Ynamite\\ViteRex\\FaviconValidator; ' . substr($page, $start, strpos($page, '// The backup file') - $start));
			echo json_encode([array_keys($sources), rex_file::$read, $sourceWarnings, strlen(base64_decode(explode(',', $sources['favicon-dark']['dataUrl'], 2)[1]))]);
		`, dir], { cwd: fileURLToPath(new URL("../../", import.meta.url)), encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr + result.stdout);
		assert.equal(result.stderr, "");
		assert.deepEqual(JSON.parse(result.stdout), [["favicon-dark"], ["favicon-dark.png"], ["favicon.svg: viterex_favicon_too_large"], 1048576]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
