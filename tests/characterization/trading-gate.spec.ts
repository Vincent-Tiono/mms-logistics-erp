import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deleteUserRow, seedLegacyUser } from "./db-fixture.js";
import { HttpClient } from "./http-client.js";
import { targets } from "./targets.js";

const node = targets.find((t) => t.name.startsWith("Node"))!;

describe("trading access gate — divisi restriction", () => {
  const otherUser = `hr_${randomUUID().slice(0, 8)}`;
  const otherPassword = "hr-test-pass";

  beforeEach(async () => {
    await seedLegacyUser(otherUser, otherPassword, "Staff", "HR");
  });

  afterEach(async () => {
    await deleteUserRow(otherUser);
  });

  it("blocks a non-IT, non-Operation divisi with 403 on the page route", async () => {
    const client = new HttpClient(node.baseUrl);
    await client.postForm(node.paths.login, {
      username: otherUser,
      password: otherPassword,
    });

    const res = await client.get(node.paths.trading);
    expect(res.status).toBe(403);
  });

  it("blocks a non-IT, non-Operation divisi with 403 on the AJAX endpoint", async () => {
    const client = new HttpClient(node.baseUrl);
    await client.postForm(node.paths.login, {
      username: otherUser,
      password: otherPassword,
    });

    const res = await client.postForm(`${node.paths.trading}?ajax=1`, {
      action: "list",
    });
    expect(res.status).toBe(403);
  });
});
