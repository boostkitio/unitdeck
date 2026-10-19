/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { buildCalendar, foldLine } from "./lib/icsFeed";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("organisations", { name: "Org A", clerkOrgId: "org_a" });
    await ctx.db.insert("organisations", { name: "Org B", clerkOrgId: "org_b" });
  });
  return {
    t,
    asA: t.withIdentity({ subject: "user_a", org_id: "org_a", org_role: "org:admin" }),
    asB: t.withIdentity({ subject: "user_b", org_id: "org_b", org_role: "org:admin" }),
  };
}

test("the feed is off until it is switched on, and the token is stable until replaced", async () => {
  const { asA } = await setup();
  expect((await asA.query(api.calendarFeed.status, {})).token).toBeNull();

  await asA.mutation(api.calendarFeed.enable, {});
  const first = (await asA.query(api.calendarFeed.status, {})).token!;
  expect(first).toMatch(/^[a-f0-9]{48}$/);

  await asA.mutation(api.calendarFeed.enable, {});
  expect((await asA.query(api.calendarFeed.status, {})).token).toBe(first);

  await asA.mutation(api.calendarFeed.enable, { replace: true });
  const second = (await asA.query(api.calendarFeed.status, {})).token!;
  expect(second).not.toBe(first);
});

test("a withdrawn, replaced or made-up token gets nothing", async () => {
  const { t, asA } = await setup();
  await asA.mutation(api.calendarFeed.enable, {});
  const old = (await asA.query(api.calendarFeed.status, {})).token!;
  await asA.mutation(api.calendarFeed.enable, { replace: true });
  const live = (await asA.query(api.calendarFeed.status, {})).token!;

  expect(await t.query(api.calendarFeed.feed, { token: old })).toBeNull();
  expect(await t.query(api.calendarFeed.feed, { token: "nonsense" })).toBeNull();
  expect(await t.query(api.calendarFeed.feed, { token: "a".repeat(48) })).toBeNull();
  expect(await t.query(api.calendarFeed.feed, { token: live })).not.toBeNull();

  await asA.mutation(api.calendarFeed.disable, {});
  expect(await t.query(api.calendarFeed.feed, { token: live })).toBeNull();
});

test("the feed carries this organisation's live shoot days and no one else's", async () => {
  const { t, asA, asB } = await setup();
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  await t.run(async (ctx) => {
    const orgs = await ctx.db.query("organisations").collect();
    const [a, b] = orgs;
    const live = await ctx.db.insert("projects", { orgId: a._id, name: "Brand film", status: "confirmed", jobNumber: "0042" });
    const gone = await ctx.db.insert("projects", { orgId: a._id, name: "Old job", status: "pencilled", archived: true });
    const other = await ctx.db.insert("projects", { orgId: b._id, name: "Not yours", status: "confirmed" });
    await ctx.db.insert("shootDays", { orgId: a._id, projectId: live, date: tomorrow, callTime: "07:30", wrapTime: "18:00", locationIds: [] });
    await ctx.db.insert("shootDays", { orgId: a._id, projectId: gone, date: tomorrow, locationIds: [] });
    await ctx.db.insert("shootDays", { orgId: b._id, projectId: other, date: tomorrow, locationIds: [] });
  });

  await asA.mutation(api.calendarFeed.enable, {});
  await asB.mutation(api.calendarFeed.enable, {});
  const token = (await asA.query(api.calendarFeed.status, {})).token!;

  const feed = (await t.query(api.calendarFeed.feed, { token }))!;
  expect(feed.name).toBe("Org A shoot days");
  expect(feed.days.map((d) => d.projectName)).toEqual(["Brand film"]);
  expect(feed.days[0]).toMatchObject({ confirmed: true, jobNumber: "0042", callTime: "07:30" });
});

test("a timed day and an all-day entry are written the way calendars expect", () => {
  const text = buildCalendar(
    "Klaxon, shoot days",
    [
      { id: "d1", date: "2026-10-05", callTime: "07:30", wrapTime: "18:00", projectName: "Film; part 1", confirmed: true, location: "Studio, London" },
      { id: "d2", date: "2026-10-31", projectName: "Pencil job", confirmed: false },
    ],
    new Date("2026-10-01T09:00:00Z")
  );
  expect(text.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  expect(text).toContain("DTSTART;TZID=Europe/London:20261005T073000");
  expect(text).toContain("DTEND;TZID=Europe/London:20261005T180000");
  expect(text).toContain("SUMMARY:Film\\; part 1");
  expect(text).toContain("LOCATION:Studio\\, London");
  expect(text).toContain("DTSTART;VALUE=DATE:20261031");
  // The last day of a month rolls over: the all-day end is the next day.
  expect(text).toContain("DTEND;VALUE=DATE:20261101");
  expect(text).toContain("SUMMARY:Pencilled: Pencil job");
  expect(text).toContain("STATUS:TENTATIVE");
  expect(text.endsWith("END:VCALENDAR\r\n")).toBe(true);
});

test("long lines are folded without splitting a character", () => {
  const folded = foldLine("DESCRIPTION:" + "é".repeat(80));
  for (const line of folded.split("\r\n")) {
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  }
  expect(folded.replaceAll("\r\n ", "")).toBe("DESCRIPTION:" + "é".repeat(80));
});
