import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";

const workflow = (await readFile(new URL("../.github/workflows/mobile-snapshot.yml", import.meta.url), "utf8"))
  .replace(/\r\n/g, "\n");
const runBlock = workflow.split("        run: |\n")[1];
assert.ok(runBlock, "workflow must contain the snapshot shell step");
const script = runBlock.replace(/^          /gm, "");

async function runWorkflow(t, respond) {
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    const result = respond(requests.length);
    response.writeHead(result.status ?? 200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(result.body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const cwd = await mkdtemp(path.join(os.tmpdir(), "mobile-snapshot-workflow-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const child = spawn("bash", ["-e", "-c", script], {
    cwd,
    env: {
      ...process.env,
      CRON_SECRET: "workflow-test-value",
      MOBILE_SNAPSHOT_URL: `http://127.0.0.1:${server.address().port}/`,
    },
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const code = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  return { code, output, requests };
}

test("rebuild continues beyond 40 batches until completion", async (t) => {
  assert.match(workflow, /timeout-minutes: 30/);
  const result = await runWorkflow(t, (batch) => ({
    body: { complete: batch === 42, nextCursor: batch === 42 ? "" : `cursor-${batch}` },
  }));
  assert.equal(result.code, 0);
  assert.equal(result.requests.length, 42);
  assert.deepEqual(result.requests[0], { limit: 1, start: true, resume: false });
  assert.deepEqual(result.requests[40], { limit: 1, start: false, resume: true, cursor: "cursor-40" });
  assert.match(result.output, /Mobile snapshot rebuild complete/);
});

test("a timeout resumes saved progress and non-success responses remain fatal", async (t) => {
  const result = await runWorkflow(t, (batch) => {
    if (batch === 1) return { body: { complete: false, nextCursor: "cursor-1" } };
    if (batch === 2) return { status: 504, body: {} };
    return { status: 401, body: { error: "Unauthorized" } };
  });
  assert.equal(result.code, 1);
  assert.deepEqual(result.requests[1], { limit: 1, start: false, resume: true, cursor: "cursor-1" });
  assert.deepEqual(result.requests[2], { limit: 1, start: false, resume: true });
  assert.match(result.output, /Mobile snapshot sync failed with HTTP 401/);
});
