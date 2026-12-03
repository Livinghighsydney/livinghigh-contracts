import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hasModule, MODULE_INFO, type ModuleKey } from "@/api/modules";

/** Small "Soon" label next to something that isn't switched on yet. */
export function SoonBadge({ text = "Soon" }: { text?: string }) {
  return <span className="soon-badge">{text}</span>;
}

export function ComingSoon({ module, title, text }: { module?: ModuleKey; title?: string; text?: string }) {
  const info = module ? MODULE_INFO[module] : undefined;
  return (
    <div className="empty-state library-empty">
      <Sparkles size={30} />
      <h3>{title ?? info?.label}</h3>
      <p>{text ?? info?.text}</p>
      <span className="soon-badge">Coming soon</span>
    </div>
  );
}

/** Full-screen pages (editor, contract document): show "Coming soon" instead while the module is off. */
export function ModulePage({ module, children }: { module: ModuleKey; children: ReactNode }) {
  if (hasModule(module)) return <>{children}</>;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6">
      <ComingSoon module={module} />
      <Button asChild variant="outline">
        <Link to="/">Back to dashboard</Link>
      </Button>
    </main>
  );
}
