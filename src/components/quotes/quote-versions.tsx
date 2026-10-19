"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Id } from "../../../convex/_generated/dataModel";
import { formatPence } from "@/lib/money";
import { statusLabel } from "@/lib/quote-labels";
import { quoteHref } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * The versions of a quote, for moving between them.
 *
 * Shows nothing for a quote that has never been revised. For one that has, it
 * says which version this is and lists the others, with a plain note on an
 * earlier version that it is a record and the latest is the one to edit.
 */
export function QuoteVersions({ quoteId }: { quoteId: Id<"quotes"> }) {
  const versions = useQuery(api.quotes.versions, { id: quoteId });
  if (!versions || versions.length < 2) return null;

  const here = versions.find((v) => v._id === quoteId);
  const latest = versions.filter((v) => v.isLatest).at(-1) ?? versions[versions.length - 1];

  return (
    <div className="mb-4 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm">
      {here && !here.isLatest && (
        <p className="mb-2">
          This is version {here.version}, an earlier version kept to refer back to. It cannot be
          changed.{" "}
          <Link href={quoteHref(latest)} className="font-medium underline underline-offset-2">
            Open the latest, version {latest.version}
          </Link>
          .
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">Versions</span>
        {versions.map((v) => (
          <Link
            key={v._id}
            href={quoteHref(v)}
            aria-current={v._id === quoteId ? "page" : undefined}
            title={`${v.number} · ${statusLabel(v.status)} · ${formatPence(v.netTotal)} exc VAT`}
            className={cn(
              "rounded-md border px-2 py-0.5 text-xs transition-colors",
              v._id === quoteId
                ? "border-foreground bg-background font-medium"
                : "border-border text-muted-foreground hover:text-foreground"
            )}
          >
            Version {v.version}
            {v.isLatest ? " (latest)" : ""}
          </Link>
        ))}
      </div>
    </div>
  );
}
