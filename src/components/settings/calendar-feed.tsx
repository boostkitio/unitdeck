"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * A calendar address for the whole team: every live production's shoot days,
 * which Google Calendar can subscribe to. No Google set-up is needed, and it
 * does not depend on who is booked on what.
 */
export function CalendarFeed() {
  const status = useQuery(api.calendarFeed.status, {});
  const enable = useMutation(api.calendarFeed.enable);
  const disable = useMutation(api.calendarFeed.disable);
  const settings = useQuery(api.organisations.settingsView, {});
  const canEdit = settings?.canEdit ?? false;
  const [busy, setBusy] = useState(false);

  if (status === undefined) return <Skeleton className="h-32 w-full" />;

  const url = status.token ? `${window.location.origin}/api/calendar/${status.token}.ics` : null;

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await action();
      toast.success(done);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not do that.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Address copied.");
    } catch {
      toast.error("Could not copy it. Select the address and copy it by hand.");
    }
  }

  return (
    <div className="space-y-4 border-t border-border pt-6">
      <div>
        <h2 className="font-heading text-lg font-semibold">Shoot days calendar</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          One calendar address with every live production&apos;s shoot days on it, for anyone on the
          team to add to Google Calendar. It shows job names, dates, call times and places, and
          nothing about crew, clients or money. Confirmed jobs are marked confirmed, the rest
          are marked pencilled.
        </p>
      </div>

      {url === null && !canEdit ? (
        <p className="text-sm text-muted-foreground">
          There is no calendar address yet. Ask an admin to create one.
        </p>
      ) : url === null ? (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void run(() => enable({}), "Calendar address created.")}
        >
          Create calendar address
        </Button>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input readOnly value={url} className="max-w-xl" aria-label="Calendar address" onFocus={(e) => e.currentTarget.select()} />
            <Button variant="secondary" onClick={() => void copy()}>
              Copy address
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            In Google Calendar, open Other calendars, choose From URL, and paste the address. Google
            refreshes it every few hours, so a new date can take a while to appear. Treat the
            address like a password: anyone who has it can see the shoot days.
          </p>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => enable({ replace: true }),
                    "New address created. The old one has stopped working."
                  )
                }
              >
                Replace the address
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void run(() => disable({}), "Calendar address switched off.")}
              >
                Switch off
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
