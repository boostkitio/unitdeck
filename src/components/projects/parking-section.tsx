"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { Id } from "../../../convex/_generated/dataModel";
import type { Parking } from "../../../convex/lib/callSheetData";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const FIELDS = [
  { key: "where", label: "Where to park", placeholder: "e.g. NCP on Great Eastern Street, level 2", rows: 2 },
  { key: "address", label: "Address for the sat nav", placeholder: "", rows: 2 },
  { key: "notes", label: "Notes", placeholder: "Cost, permits, loading, gate codes", rows: 3 },
] as const;

/**
 * Where the unit parks.
 *
 * One answer for the whole production, which is how it is asked: crew want to
 * know where to leave the car, not which of the day's locations it belongs to.
 * It goes onto the call sheet under its own Parking heading when the sheet is
 * generated. A location can still carry parking notes of its own, and those
 * print with the location.
 */
export function ParkingSection({
  projectId,
  parking,
}: {
  projectId: Id<"projects">;
  parking: Parking | undefined;
}) {
  const save = useMutation(api.projects.setParking);
  const [draft, setDraft] = useState<Parking>(parking ?? {});
  const [busy, setBusy] = useState(false);

  // Compared as written, so a field typed and then emptied is not "unsaved".
  const changed = FIELDS.some(
    ({ key }) => (draft[key] ?? "").trim() !== (parking?.[key] ?? "").trim(),
  );

  async function handleSave() {
    setBusy(true);
    try {
      await save({ id: projectId, parking: draft });
      toast.success("Parking saved. New call sheets will carry it.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the parking.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mt-12">
      <CardHeader>
        <CardTitle>Parking</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {FIELDS.map(({ key, label, placeholder, rows }) => (
          <div key={key} className="space-y-2">
            <Label htmlFor={`parking-${key}`}>{label}</Label>
            <Textarea
              id={`parking-${key}`}
              rows={rows}
              placeholder={placeholder}
              value={draft[key] ?? ""}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
            />
          </div>
        ))}
        <div className="flex items-center gap-3">
          <Button size="sm" disabled={!changed || busy} onClick={handleSave}>
            {busy ? "Saving…" : "Save parking"}
          </Button>
          <p className="text-xs text-muted-foreground">
            Shown on the call sheet under Parking, once there is something to show. A sheet that
            is already drafted keeps what it has until you regenerate it or add it there.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
