import { NextRequest } from "next/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../../../../convex/_generated/api";
import { buildCalendar } from "../../../../../convex/lib/icsFeed";

export const runtime = "nodejs";
// Calendar apps poll this on their own schedule; it is never cached by us.
export const dynamic = "force-dynamic";

/**
 * The subscribable shoot-day calendar. The token in the address is the only
 * credential: Google Calendar cannot sign in. A wrong or withdrawn token is a
 * plain 404 that says nothing about which.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = raw.replace(/\.ics$/i, "");

  const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  const feed = await convex.query(api.calendarFeed.feed, { token });
  if (!feed) return new Response("Not found", { status: 404 });

  return new Response(buildCalendar(feed.name, feed.days, new Date()), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, max-age=300",
      "X-Robots-Tag": "noindex",
    },
  });
}
