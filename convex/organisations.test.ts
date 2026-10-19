/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

test("projects.list requires an authenticated org", async () => {
  const t = convexTest(schema, modules);
  await expect(t.query(api.projects.list, {})).rejects.toThrow("Not authenticated");
});

test("org-scoped project listing works end to end", async () => {
  const t = convexTest(schema, modules);
  const orgId = await t.run(async (ctx) =>
    ctx.db.insert("organisations", { name: "Test Org", clerkOrgId: "org_test1" })
  );
  await t.run(async (ctx) =>
    ctx.db.insert("projects", { orgId, name: "Shoot A", status: "brief" })
  );
  const asUser = t.withIdentity({ subject: "user_1", org_id: "org_test1", org_role: "org:admin" });
  const projects = await asUser.query(api.projects.list, {});
  expect(projects).toHaveLength(1);
  expect(projects[0].name).toBe("Shoot A");
});

async function setup() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("organisations", { name: "Klaxon", clerkOrgId: "org_a" });
  });
  return { t, asA: t.withIdentity({ subject: "user_a", org_id: "org_a", org_role: "org:admin" }) };
}

test("updateSettings persists and settingsView reads it back", async () => {
  const { asA } = await setup();
  await asA.mutation(api.organisations.updateSettings, {
    brandColor: "#123456",
    invoicing: { legalName: "Klaxon Studio Ltd", invoiceEmail: "invoices@klaxon.studio" },
    confidentialByDefault: true,
  });
  const view = await asA.query(api.organisations.settingsView, {});
  expect(view?.brandColor).toBe("#123456");
  expect(view?.invoicing?.legalName).toBe("Klaxon Studio Ltd");
  expect(view?.confidentialByDefault).toBe(true);
});

test("an org admin can change company settings (org_role claim)", async () => {
  const { t } = await setup();
  const admin = t.withIdentity({ subject: "user_x", org_id: "org_a", org_role: "org:admin" });
  await admin.mutation(api.organisations.updateSettings, { brandColor: "#ff0000" });
  const view = await admin.query(api.organisations.settingsView, {});
  expect(view.brandColor).toBe("#ff0000");
  expect(view.canEdit).toBe(true);
});

test("an org admin can change company settings (compressed o.rol claim)", async () => {
  const { t } = await setup();
  const admin = t.withIdentity({ subject: "user_x", o: { id: "org_a", rol: "admin" } });
  await admin.mutation(api.organisations.updateSettings, { brandColor: "#00ff00" });
  expect((await admin.query(api.organisations.settingsView, {})).brandColor).toBe("#00ff00");
});

test("a plain member cannot change company settings, and sees them read-only", async () => {
  const { t, asA } = await setup();
  await asA.mutation(api.organisations.updateSettings, { brandColor: "#123456" });
  const member = t.withIdentity({ subject: "user_x", org_id: "org_a", org_role: "org:member" });
  await expect(
    member.mutation(api.organisations.updateSettings, { brandColor: "#000000" })
  ).rejects.toThrow("Only an organisation admin");
  await expect(member.mutation(api.organisations.generateLogoUploadUrl, {})).rejects.toThrow(
    "Only an organisation admin"
  );
  const view = await member.query(api.organisations.settingsView, {});
  expect(view.canEdit).toBe(false);
  expect(view.brandColor).toBe("#123456");
});

test("a member cannot change the calendar sync setting", async () => {
  const { t } = await setup();
  const member = t.withIdentity({ subject: "user_x", o: { id: "org_a", rol: "member" } });
  await expect(member.mutation(api.calendarSync.configure, { enabled: true })).rejects.toThrow(
    "Only an organisation admin"
  );
});

test("a member can still set their own name", async () => {
  const { t } = await setup();
  const member = t.withIdentity({ subject: "user_x", org_id: "org_a", org_role: "org:member" });
  await member.mutation(api.memberProfiles.setName, { firstName: "Sam", lastName: "Lee" });
  expect((await member.query(api.memberProfiles.mine, {}))?.firstName).toBe("Sam");
});

test("callSheetDefaults returns the mergeable defaults", async () => {
  const { asA } = await setup();
  await asA.mutation(api.organisations.updateSettings, {
    confidentialByDefault: true,
    invoicing: { invoiceEmail: "invoices@klaxon.studio" },
  });
  const defaults = await asA.query(api.organisations.callSheetDefaults, {});
  expect(defaults.confidential).toBe(true);
  expect(defaults.invoicing?.invoiceEmail).toBe("invoices@klaxon.studio");
});

test("a token with no organisation role cannot change company settings", async () => {
  const { t } = await setup();
  const noRole = t.withIdentity({ subject: "user_x", org_id: "org_a" });
  await expect(
    noRole.mutation(api.organisations.updateSettings, { brandColor: "#000000" })
  ).rejects.toThrow("Only an organisation admin");
});
