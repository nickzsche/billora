import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";

async function start(t, secret) {
  const dir = await mkdtemp(join(tmpdir(), "billora-test-"));
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const url = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, BILLORA_DATA_DIR: dir, DATABASE_URL: "", AUTH_SECRET_FILE_CONTENTS: "", AUTH_SECRET: secret, NODE_ENV: "production" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const stopped = once(child, "exit");
  t.after(async () => {
    child.kill();
    await stopped;
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error("Next.js exited before accepting requests");
    if (await fetch(url + "/login").then(r => r.ok).catch(() => false)) break;
    await delay(100);
  }
  return (path, body, cookie = "", method = "POST") => fetch(url + path, {
    method, headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

const account = (name) => ({ name, email: name + "@example.test", password: "integration-fixture" });

test("unconfigured production authentication rejects registration", async (t) => {
  const call = await start(t, "");
  assert.equal((await call("/api/auth/register", account("Missing"))).status, 503);
});

test("invoice edits require a client in the same workspace", async (t) => {
  const call = await start(t, "billora-integration-secret");
  async function workspace(name) {
    const signup = await call("/api/auth/register", account(name));
    assert.equal(signup.status, 200);
    const setCookie = signup.headers.get("set-cookie");
    assert.match(setCookie, /; Secure/i);
    const cookie = setCookie.split(";")[0];
    const response = await call("/api/clients", { name: name + " client" }, cookie);
    assert.equal(response.status, 200);
    return { cookie, client: (await response.json()).client };
  }
  const first = await workspace("First");
  const second = await workspace("Second");
  const items = [{ description: "Consulting", quantity: 1, unitPrice: 100 }];
  const response = await call("/api/invoices", { clientId: first.client.id, items }, first.cookie);
  assert.equal(response.status, 200);
  const invoice = (await response.json()).invoice;
  const path = "/api/invoices/" + invoice.id;
  assert.equal((await call(path, { items, clientId: second.client.id }, first.cookie, "PUT")).status, 400);
  const accepted = await call(path, { items, clientId: first.client.id }, first.cookie, "PUT");
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).invoice.clientId, first.client.id);
});
