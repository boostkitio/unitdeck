/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { normaliseTermsUrl } from "./organisations";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  await t.run((ctx) => ctx.db.insert("organisations", { name: "Klaxon", clerkOrgId: "org_a" }));
  return { t, asA: t.withIdentity({ subject: "user_a", org_id: "org_a", org_role: "org:admin" }) };
}

test("a new quote does not carry the estimates statement as a caveat", async () => {
  const { asA } = await setup();
  const id = await asA.mutation(api.quotes.create, {});
  const caveats = (await asA.query(api.quotes.get, { id }))!.quote.caveats ?? [];
  expect(caveats.some((c) => /subject to change/i.test(c))).toBe(false);
});

test("client notes and internal notes are saved, trimmed and can be cleared", async () => {
  const { asA } = await setup();
  const id = await asA.mutation(api.quotes.create, {});
  await asA.mutation(api.quotes.update, {
    id,
    clientNotes: "  Travel is a guess.  ",
    internalNotes: "Chase the client on Friday.",
  });
  const quote = (await asA.query(api.quotes.get, { id }))!.quote;
  expect(quote.clientNotes).toBe("Travel is a guess.");
  expect(quote.internalNotes).toBe("Chase the client on Friday.");

  await asA.mutation(api.quotes.update, { id, internalNotes: null });
  expect((await asA.query(api.quotes.get, { id }))!.quote.internalNotes).toBeUndefined();
});

test("internal notes never reach the page that is printed to PDF", async () => {
  const { t, asA } = await setup();
  const id = await asA.mutation(api.quotes.create, {});
  await asA.mutation(api.quotes.update, {
    id,
    clientNotes: "For the client.",
    internalNotes: "Not for the client.",
  });
  const { token } = await asA.mutation(api.quotes.createRenderToken, { id });
  const seen = await t.query(api.quotes.getByRenderToken, { token });
  expect(seen?.quote.clientNotes).toBe("For the client.");
  expect(seen?.quote.internalNotes).toBeUndefined();
  expect(JSON.stringify(seen)).not.toContain("Not for the client.");
});

test("notes come across when a quote is duplicated", async () => {
  const { asA } = await setup();
  const id = await asA.mutation(api.quotes.create, {});
  await asA.mutation(api.quotes.update, { id, clientNotes: "A", internalNotes: "B" });
  const copy = await asA.mutation(api.quotes.duplicate, { id });
  const quote = (await asA.query(api.quotes.get, { id: copy }))!.quote;
  expect(quote.clientNotes).toBe("A");
  expect(quote.internalNotes).toBe("B");
});

test("the terms link is saved, shown on the quote and can be removed", async () => {
  const { asA } = await setup();
  const id = await asA.mutation(api.quotes.create, {});
  expect((await asA.query(api.quotes.get, { id }))!.company.termsUrl).toBeNull();

  await asA.mutation(api.organisations.setTermsUrl, { termsUrl: "klaxon.tv/terms" });
  expect((await asA.query(api.quotes.get, { id }))!.company.termsUrl).toBe(
    "https://klaxon.tv/terms"
  );
  expect((await asA.query(api.organisations.settingsView, {})).termsUrl).toBe(
    "https://klaxon.tv/terms"
  );

  await asA.mutation(api.organisations.setTermsUrl, { termsUrl: "  " });
  expect((await asA.query(api.quotes.get, { id }))!.company.termsUrl).toBeNull();
});

test("a terms link that is not a web address is refused", async () => {
  const { asA } = await setup();
  await expect(
    asA.mutation(api.organisations.setTermsUrl, { termsUrl: "javascript:alert(1)" })
  ).rejects.toThrow(/web address/i);
  await expect(
    asA.mutation(api.organisations.setTermsUrl, { termsUrl: "not a url" })
  ).rejects.toThrow(/web address/i);
});

test("normaliseTermsUrl adds https and keeps existing schemes", () => {
  expect(normaliseTermsUrl("")).toBeNull();
  expect(normaliseTermsUrl("http://a.co/t")).toBe("http://a.co/t");
  expect(normaliseTermsUrl("a.co/t")).toBe("https://a.co/t");
  expect(normaliseTermsUrl("ftp://a.co")).toBe("invalid");
});
