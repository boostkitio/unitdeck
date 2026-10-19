import { ConvexHttpClient } from "convex/browser";
import { clerkClient } from "@clerk/nextjs/server";
import { api } from "../../../../../convex/_generated/api";
import { QuoteDocument } from "@/components/quotes/quote-document";
import { PrintPageStyles } from "@/components/print-page-styles";

export const dynamic = "force-dynamic";

/**
 * The owner's address, and a name if they have not set one in UnitDeck.
 *
 * The on-screen copy reads these off the browser's login, which the renderer
 * does not have, so a PDF came out without the owner's email. Asked of Clerk
 * here instead. Failing quietly is right: the quote prints without them
 * rather than not printing.
 */
async function ownerFromClerk(userId: string | undefined) {
  if (!userId) return { name: null, email: null };
  try {
    const user = await (await clerkClient()).users.getUser(userId);
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
    const email = user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress;
    return { name: name || null, email: email ?? null };
  } catch {
    return { name: null, email: null };
  }
}

/**
 * The client's copy, addressed by a short-lived token so a headless browser
 * can read it without a login. Same component as the page inside the app, so
 * the PDF is the document that was on screen rather than a second rendering
 * of it that drifts.
 */
export default async function PrintQuotePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const client = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  const data = await client.query(api.quotes.getByRenderToken, { token });
  if (!data) {
    return <p className="p-8 text-sm">This print link has expired.</p>;
  }
  // The same person the name on the quote follows: the owner, or whoever wrote
  // it when nobody has been made the owner.
  const owner = await ownerFromClerk(data.quote.ownerId ?? data.quote.createdBy);
  return (
    <>
      <PrintPageStyles />
      <QuoteDocument
        data={data}
        ownerName={data.quote.producerName ?? owner.name}
        ownerEmail={data.quote.producerEmail ?? owner.email}
      />
    </>
  );
}
