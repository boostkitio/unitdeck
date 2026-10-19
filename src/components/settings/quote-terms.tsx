"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * The link to the terms and conditions, printed on every quote.
 * Saves on its own, apart from the rest of the settings.
 */
export function QuoteTerms() {
  const settings = useQuery(api.organisations.settingsView, {});
  const save = useMutation(api.organisations.setTermsUrl);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (settings === undefined) return null;
  const stored = settings.termsUrl ?? "";
  const value = draft ?? stored;

  async function submit() {
    setSaving(true);
    try {
      await save({ termsUrl: value });
      setDraft(null);
      toast.success(value.trim() ? "Terms link saved." : "Terms link removed.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the link.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Quote terms</h2>
      <Label htmlFor="settings-terms-url">Terms and conditions link</Label>
      <div className="flex gap-2">
        <Input
          id="settings-terms-url"
          type="url"
          placeholder="https://example.com/terms"
          value={value}
          disabled={!settings.canEdit}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button disabled={!settings.canEdit || saving || value === stored} onClick={() => void submit()}>
          {saving ? "Saving…" : "Save link"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Printed at the bottom of every quote. Leave it empty to leave it off.
      </p>
    </section>
  );
}
