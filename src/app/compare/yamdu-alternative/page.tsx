import type { Metadata } from "next";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { BRAND } from "@/lib/brand";
import { JsonLd, breadcrumbs, marketingMetadata } from "@/lib/marketing-metadata";

const PATH = "/compare/yamdu-alternative";

export const metadata: Metadata = marketingMetadata({
  title: "Yamdu alternative for corporate and branded video",
  description:
    "Yamdu is built for scripted film and TV. UnitDeck runs video production companies: AI call sheets from the client brief, live crew confirmations and no limit on projects or crew.",
  path: PATH,
});

export default function YamduAlternativePage() {
  return (
    <MarketingShell source="compare-yamdu">
      <JsonLd
        data={{
          "@context": "https://schema.org",
          ...breadcrumbs([{ name: "Yamdu alternative", path: PATH }]),
        }}
      />
      <h1 className="mt-4 text-3xl font-bold tracking-tight">
        A Yamdu alternative for companies that shoot every week
      </h1>
      <p className="mt-4 text-neutral-600">
        Yamdu is serious software for scripted film and TV: script breakdowns, stripboards,
        day-out-of-days reports and payroll time cards, trusted by broadcasters. If that is your
        world, use it. {BRAND.name} exists for a different one: corporate and branded video
        companies whose productions start with a client email, not a screenplay.
      </p>

      <h2 className="mt-10 text-xl font-semibold tracking-tight">Three practical differences</h2>

      <h3 className="mt-6 text-base font-semibold">1. Your brief is not a script</h3>
      <p className="mt-2 text-neutral-600">
        Yamdu&apos;s workflow begins with importing a screenplay and breaking it down. A corporate
        producer holds an email thread and a deadline. {BRAND.name}&apos;s Brief Parser reads that
        email and proposes the project, the client and the shoot days; the producer approves and
        edits. Nothing to import, nothing to break down.
      </p>

      <h3 className="mt-6 text-base font-semibold">2. Projects are not metered</h3>
      <p className="mt-2 text-neutral-600">
        As of 14 December 2026,{" "}
        <a
          className="underline underline-offset-4"
          href="https://www.yamdu.com/en/pricing/"
          rel="noopener"
        >
          Yamdu&apos;s pricing page
        </a>{" "}
        lists its Flex plan at $45 per month for one user and one project, with each additional
        project another $45 per month. Its Studio plan, with unlimited projects, is $199 per month
        billed annually. On Flex, a company that starts a new production every week adds a project
        every week. {BRAND.name} has no limit on the number of projects or crew recipients.
      </p>

      <h3 className="mt-6 text-base font-semibold">3. Built to run the shoot day</h3>
      <p className="mt-2 text-neutral-600">
        {BRAND.name} keeps going after the call sheet is sent: every crew member gets a personal
        no-login mobile page with their call time, maps, parking and safety notes; they confirm with
        one tap; the producer watches confirmations land in real time, chases stragglers with an
        AI-drafted nudge, and takes check-ins on the morning of the shoot. The wrap report writes
        itself from what actually happened.
      </p>

      <h2 className="mt-10 text-xl font-semibold tracking-tight">Choose Yamdu if</h2>
      <p className="mt-3 text-neutral-600">
        You make scripted drama, documentaries with large crews, or episodic TV and need breakdowns,
        DOODs, budgeting and payroll in one enterprise system.
      </p>
      <h2 className="mt-6 text-xl font-semibold tracking-tight">Choose {BRAND.name} if</h2>
      <p className="mt-3 text-neutral-600">
        You run a video production company. Client briefs in, polished call sheets out, crew
        confirmed, day run, wrapped. {BRAND.name} is the operating system for that week, with AI
        doing the admin.
      </p>
    </MarketingShell>
  );
}
