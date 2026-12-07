/**
 * "Features" button in the template editor and in New contract: hide or show single panels, blocks, settings and
 * buttons for the whole team (api/features.ts, backend/app/features.py). Only shown to people who may switch modules;
 * the backend checks it as well. Hidden features show greyed out as "In development" for everyone.
 */
import { useState } from "react";
import { LoaderCircle, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { authApi } from "@/api/auth";
import { http } from "@/api/http";
import { BASIC_OFF, FEATURE_GROUPS, FEATURES, featuresOff, type FeatureGroup } from "@/api/features";

export function FeaturesButton({ first = [], className = "" }: { first?: FeatureGroup[]; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!authApi.canSwitchModules()) return null;
  return (
    <>
      <button type="button" className={`doc-manage ${className}`} onClick={() => setOpen(true)} title="Choose what the team can use (only you see this)">
        <SlidersHorizontal size={14} /> Features
      </button>
      {open && <FeatureSwitches first={first} onClose={() => setOpen(false)} />}
    </>
  );
}

function FeatureSwitches({ first, onClose }: { first: FeatureGroup[]; onClose: () => void }) {
  const [off, setOff] = useState<Set<string>>(() => new Set(featuresOff()));
  const [busy, setBusy] = useState(false);
  const groups = [...first, ...FEATURE_GROUPS.filter((g) => !first.includes(g))];

  async function save(next: Set<string>, done: string) {
    const before = off;
    setOff(next); // looks instant; put back if it fails
    setBusy(true);
    try {
      const r = await http.put<{ off: string[] }>("/api/settings/features", { off: [...next] });
      setOff(new Set(r.off));
      await authApi.refreshModules();
      toast.success(done);
    } catch (e) {
      setOff(before);
      toast.error(e instanceof Error ? e.message : "That couldn’t be saved. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const flip = (key: string, on: boolean, label: string) => {
    const next = new Set(off);
    if (on) next.delete(key);
    else next.add(key);
    void save(next, `${label}: ${on ? "shown" : "hidden (In development)"} for everyone.`);
  };
  const setGroup = (g: FeatureGroup, on: boolean) => {
    const next = new Set(off);
    for (const f of FEATURES.filter((x) => x.group === g)) on ? next.delete(f.key) : next.add(f.key);
    void save(next, `${g}: all ${on ? "shown" : "hidden"}.`);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[560px] bg-card max-h-[88vh] overflow-y-auto">
        <DialogTitle>Features</DialogTitle>
        <DialogDescription>
          Choose what the team can use in the template editor and New contract. Hidden ones show greyed out as “In development”.
          Changes apply to everyone straight away; nothing is deleted. Only you see this.
        </DialogDescription>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(new Set(BASIC_OFF), "Basic only: the team can edit and send; the rest shows “In development”.")}>
            Basic only
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(new Set(), "Everything is shown.")}>
            Show everything
          </Button>
          {busy && <LoaderCircle size={16} className="animate-spin self-center" aria-label="Saving" />}
        </div>
        {groups.map((g) => {
          const items = FEATURES.filter((f) => f.group === g);
          const allOn = items.every((f) => !off.has(f.key));
          return (
            <section key={g} className="mt-2">
              <div className="flex items-center justify-between border-b pb-1">
                <h3 className="text-sm font-semibold">{g}</h3>
                <button type="button" className="text-xs text-muted-foreground underline" disabled={busy} onClick={() => setGroup(g, !allOn)}>
                  {allOn ? "Hide all" : "Show all"}
                </button>
              </div>
              {items.map((f) => (
                <label key={f.key} className="flex items-center gap-3 py-1.5 text-sm">
                  <Switch checked={!off.has(f.key)} disabled={busy} onCheckedChange={(on) => flip(f.key, on, f.label)} aria-label={f.label} />
                  <span className="flex-1">
                    {f.label}
                    {f.text && <span className="block text-xs text-muted-foreground">{f.text}</span>}
                  </span>
                  {off.has(f.key) && <span className="soon-badge">In development</span>}
                </label>
              ))}
            </section>
          );
        })}
      </DialogContent>
    </Dialog>
  );
}

/** Small grey tag next to a hidden feature. */
export function InDev() {
  return <span className="soon-badge in-dev">In development</span>;
}
