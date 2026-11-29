import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addHost, allowedHosts, loadConfig, saveConfig, resolveHost, HostNotAllowed } from "../src/config.ts";

beforeEach(() => {
  process.env.SUPERSET_CAPTAIN_HOME = mkdtempSync(join(tmpdir(), "captain-config-"));
});

test("with no config file no host is allowed", () => {
  assert.deepEqual(allowedHosts(), []);
  assert.throws(() => resolveHost("mac"), HostNotAllowed);
});

test("an added host resolves by alias and by id", () => {
  addHost("vm", "host-vm-1");
  assert.deepEqual(resolveHost("vm"), { alias: "vm", hostId: "host-vm-1" });
  assert.deepEqual(resolveHost("host-vm-1"), { alias: "vm", hostId: "host-vm-1" });
});

test("a blocked host is refused even when it is also listed as a host", () => {
  saveConfig({ hosts: { shared: "host-shared" }, blocked: ["host-shared", "superset-host"] });
  assert.throws(() => resolveHost("shared"), HostNotAllowed);
  assert.throws(() => resolveHost("host-shared"), HostNotAllowed);
  assert.throws(() => resolveHost("superset-host"), HostNotAllowed);
  assert.deepEqual(allowedHosts(), []);
});

test("adding a blocked host id is refused", () => {
  saveConfig({ hosts: {}, blocked: ["host-shared"] });
  assert.throws(() => addHost("shared", "host-shared"), HostNotAllowed);
  assert.deepEqual(loadConfig().hosts, {});
});

test("an unknown alias is refused", () => {
  addHost("mac", "host-mac-1");
  assert.throws(() => resolveHost("laptop-of-someone"), HostNotAllowed);
});
