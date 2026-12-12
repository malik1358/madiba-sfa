import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("service worker does not turn a page load into net::ERR_FAILED", () => {
  const worker = readFileSync(join(root, "public/sw.js"), "utf8");
  const shell = readFileSync(join(root, "app/components/PwaShell.jsx"), "utf8");

  assert.equal(worker.includes("Response.error"), false);
  assert.equal(worker.includes("respondWith"), false);
  assert.equal(worker.includes("clients.claim"), false);
  assert.match(worker, /self\.registration\.unregister\(\)/);
  assert.equal(shell.includes('register("/sw.js")'), false);
  assert.match(shell, /registration\.unregister\(\)/);
});
