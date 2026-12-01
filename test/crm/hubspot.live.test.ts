import { describe, expect, it } from "vitest";
import { HubSpotConnector } from "../../src/crm/index.js";

// Runs against a real HubSpot account, only when HUBSPOT_TOKEN is set (never in CI). Use a
// developer test account. The test creates one contact, works with it and deletes it; it
// doesn't touch any other record.
//
//   HUBSPOT_TOKEN=... pnpm exec vitest run test/crm/hubspot.live.test.ts
const token = process.env.HUBSPOT_TOKEN?.trim();

describe.runIf(Boolean(token))("HubSpot (live)", () => {
  it("creates, reads, searches, updates and deletes a contact", { timeout: 60_000 }, async () => {
    const crm = new HubSpotConnector({ token: token ?? "" });
    // example.com is reserved for examples, so this address can't belong to anyone.
    const email = `dealgate-live-test-${Date.now()}@example.com`;
    const created = await crm.create("contacts", {
      email,
      firstname: "Dealgate",
      lastname: "Live Test",
    });

    try {
      expect(await crm.get("contacts", created.id, ["email", "jobtitle"])).toEqual({
        object: "contacts",
        id: created.id,
        fields: { email, jobtitle: null },
      });

      // HubSpot's search index catches up a few seconds after a write.
      let found: string[] = [];
      for (let attempt = 0; attempt < 10 && found.length === 0; attempt++) {
        found = (await crm.search("contacts", { where: { email } })).map((r) => r.id);
        if (found.length === 0) await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      expect(found).toEqual([created.id]);

      await crm.update("contacts", created.id, { jobtitle: "Test", lastname: null });
      expect((await crm.get("contacts", created.id, ["jobtitle", "lastname"]))?.fields).toEqual({
        jobtitle: "Test",
        lastname: null,
      });

      const whole = await crm.get("contacts", created.id);
      expect(whole?.fields).toMatchObject({ email, jobtitle: "Test" });
      expect(whole?.fields).not.toHaveProperty("hs_object_id");
    } finally {
      await crm.delete("contacts", created.id);
    }
    expect(await crm.get("contacts", created.id, ["email"])).toBeUndefined();
  });
});
