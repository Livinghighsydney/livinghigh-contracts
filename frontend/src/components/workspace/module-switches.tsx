/**
 * Settings → Modules: switch finished modules on or off for the whole team (backend/app/modules.py).
 * Only shown to people with `can_switch_modules`; the backend checks it as well.
 */
import { useEffect, useState } from "react";
import { LoaderCircle, ToggleRight, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { authApi } from "@/api/auth";
import { http } from "@/api/http";
import { MODULE_INFO, MODULE_ORDER, type ModuleKey, type ModuleSwitch } from "@/api/modules";
import { SoonBadge } from "./coming-soon";
import { Modal } from "./common";

const names = (keys: ModuleKey[]) => keys.map((k) => `“${MODULE_INFO[k].label}”`).join(", ");

export function ModuleSwitches() {
  const [items, setItems] = useState<ModuleSwitch[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<ModuleKey | null>(null);
  const [ask, setAsk] = useState<{ item: ModuleSwitch; on: boolean; also: ModuleKey[]; warnings: string[] } | null>(null);

  function load() {
    setError("");
    http
      .get<ModuleSwitch[]>("/api/settings/modules")
      .then(setItems)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn’t load the modules."));
  }
  useEffect(load, []);

  async function apply(key: ModuleKey, on: boolean) {
    setBusy(key);
    try {
      setItems(await http.put<ModuleSwitch[]>(`/api/settings/modules/${key}`, { on }));
      await authApi.refreshModules();
      toast.success(`${MODULE_INFO[key].label} is now ${on ? "on" : "off"} for everyone.`);
      setAsk(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That couldn’t be saved. Try again.");
    } finally {
      setBusy(null);
    }
  }

  /** One click, unless it changes other modules too or the module has a warning — then ask first. */
  function flip(item: ModuleSwitch, on: boolean) {
    const all = items ?? [];
    const also = all
      .filter((m) => (on ? !m.on && item.needs.includes(m.key) : m.on && m.needs.includes(item.key)))
      .map((m) => m.key);
    const warnings = on
      ? [...new Set(all.filter((m) => m.key === item.key || also.includes(m.key)).flatMap((m) => (m.warning ? [m.warning] : [])))]
      : [];
    if (also.length || warnings.length) setAsk({ item, on, also, warnings });
    else void apply(item.key, on);
  }

  const sorted = [...(items ?? [])].sort((a, b) => MODULE_ORDER.indexOf(a.key) - MODULE_ORDER.indexOf(b.key));
  return (
    <div className="settings-list mb-10">
      <h2 className="section-title flex items-center gap-2 pb-3">
        <ToggleRight size={17} />
        Modules
      </h2>
      <p className="text-xs text-muted-foreground">
        Switch a module on and the whole team can use it straight away. Off shows “Soon” again; nothing is deleted and links
        already sent keep working. Only you can see these switches.
      </p>
      {error && (
        <div className="notice mt-4">
          {error}
          <Button size="sm" variant="outline" onClick={load}>
            Try again
          </Button>
        </div>
      )}
      {!items && !error && <LoaderCircle size={16} className="mt-4 animate-spin" aria-label="Loading" />}
      {sorted.map((m) => {
        const info = MODULE_INFO[m.key];
        return (
          <div className="settings-row" key={m.key}>
            <div>
              <h3>{info.label}</h3>
              <p>{info.text}</p>
              {m.needs.length > 0 && <p>Needs {names(m.needs)}.</p>}
              {m.warning && (
                <p className="flex gap-1.5">
                  <TriangleAlert size={13} className="mt-0.5 shrink-0 text-amber-600" />
                  {m.warning}
                </p>
              )}
            </div>
            <div className="flex items-center gap-3">
              <Switch checked={m.on} disabled={busy !== null} onCheckedChange={(on) => flip(m, on)} aria-label={info.label} />
              {busy === m.key ? <LoaderCircle size={14} className="animate-spin" /> : m.on ? <span className="text-sm font-medium">On for everyone</span> : <SoonBadge />}
            </div>
          </div>
        );
      })}
      {ask && (
        <Modal
          title={`Turn ${ask.on ? "on" : "off"} ${MODULE_INFO[ask.item.key].label}?`}
          description="This changes it for the whole team straight away."
          onClose={() => !busy && setAsk(null)}
        >
          {ask.also.length > 0 && (
            <p className="text-sm">
              This also turns {ask.on ? "on" : "off"} {names(ask.also)}
              {ask.on ? ", because it needs them." : ", because it can’t work without this."}
            </p>
          )}
          {ask.warnings.map((w) => (
            <p key={w} className="flex gap-2 text-sm">
              <TriangleAlert size={16} className="mt-0.5 shrink-0 text-amber-600" />
              {w}
            </p>
          ))}
          <div className="mt-3 flex justify-end gap-3">
            <Button variant="outline" disabled={busy !== null} onClick={() => setAsk(null)}>
              Cancel
            </Button>
            <Button disabled={busy !== null} onClick={() => void apply(ask.item.key, ask.on)}>
              {busy && <LoaderCircle className="animate-spin" />}
              Turn {ask.on ? "on" : "off"}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
