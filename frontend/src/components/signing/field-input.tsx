import { useRef, useState } from "react";
import { Camera, FileText, ImageIcon, LoaderCircle, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FieldValue, SignField, SignFile } from "@/api/sign";
import { SignaturePad } from "./signature-pad";
import { CameraCapture } from "./camera-capture";

export const TYPE_NAME: Record<string, string> = {
  SIGNATURE: "Signature", INITIALS: "Initials", DATE: "Date signed", NAME: "Full name", EMAIL: "Email",
  TEXT: "Text", NUMBER: "Number", CHECKBOX: "Checkbox", RADIO: "Choice", DROPDOWN: "Choice",
  ATTACHMENT: "Attachment", PHOTO: "Photo",
};
export const UPLOAD_TYPES = ["SIGNATURE", "INITIALS", "PHOTO", "ATTACHMENT"];

/** The "Next" button in the answer panel submits this form (text, dates and "tick all that apply"). */
export const ANSWER_FORM = "sign-answer";
/** Boxes whose answer is sent by that button; the others save as soon as something is picked or uploaded. */
export const usesForm = (f: SignField) =>
  !UPLOAD_TYPES.includes(f.type) && (f.tickOnly ? Boolean(f.staffFill) && f.groupMode === "any" : f.type !== "RADIO" && f.type !== "DROPDOWN");

export function fieldTitle(f: SignField): string {
  if (f.tickOnly && f.staffFill) return f.group || "Tick box";
  return (f.label ?? "").trim() || TYPE_NAME[f.type] || f.type;
}

/** dd/mm/yyyy ⇄ yyyy-mm-dd (the browser date picker). */
const toIso = (v: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
};
const fromIso = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
};

export function FieldInput({
  field,
  value,
  files,
  groupOptions,
  personName,
  busy,
  onSave,
  onUpload,
  onRemoveFile,
}: {
  field: SignField;
  value: FieldValue;
  files: SignFile[];
  /** Staff tick box question: the options of every box with the same question. */
  groupOptions?: string[] | undefined;
  personName: string;
  busy: boolean;
  onSave: (value: FieldValue) => void;
  onUpload: (file: Blob, filename: string, extra?: { capture?: "camera" | "file"; signature_kind?: "drawn" | "typed" }) => void;
  onRemoveFile: (id: string) => void;
}) {
  const t = field.type;
  const [text, setText] = useState(typeof value === "string" ? value : t === "NAME" ? personName : "");
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  if (t === "SIGNATURE" || t === "INITIALS")
    return (
      <div className="flex flex-col gap-3">
        {files[0] && (
          <div className="rounded-md border border-border bg-white p-2">
            <p className="text-[11px] text-muted-foreground mb-1">Current</p>
            <img src={files[0].url} alt="" className="h-16 object-contain" />
          </div>
        )}
        <SignaturePad
          defaultName={personName}
          initials={t === "INITIALS"}
          busy={busy}
          onDone={(png, kind) => onUpload(png, `${t.toLowerCase()}.png`, { signature_kind: kind })}
        />
      </div>
    );

  if (t === "PHOTO")
    return (
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          Take a clear photo now with your camera. It’s stored privately and printed in the agreement.
        </p>
        <CameraCapture busy={busy} onDone={(blob, capture, name) => onUpload(blob, name, { capture })} />
      </div>
    );

  if (t === "ATTACHMENT") {
    const max = field.maxFiles || 1;
    return (
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          Upload a PDF or a photo (JPG, PNG, HEIC), up to 15 MB{max > 1 ? ` — up to ${max} files (e.g. front and back)` : ""}.
          Your files are stored privately and only Living High staff can open them.
        </p>
        {files.length > 0 && (
          <ul className="flex flex-col gap-2">
            {files.map((f) => (
              <li key={f.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                {f.content_type.startsWith("image/") ? <ImageIcon size={16} /> : <FileText size={16} />}
                <span className="truncate flex-1">{f.filename}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => onRemoveFile(f.id)} aria-label={`Remove ${f.filename}`}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {/* Two clear choices: the phone camera opens straight away, or pick a file/photo already on the device */}
        <input
          ref={cameraInput}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUpload(f, f.name || "photo.jpg");
            e.target.value = "";
          }}
        />
        <input
          ref={fileInput}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/heic,image/heif,image/webp,.heic,.heif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUpload(f, f.name);
            e.target.value = "";
          }}
        />
        {files.length >= max && (
          <p className="text-[11px] text-muted-foreground">Adding another replaces the oldest file.</p>
        )}
        <div className="grid grid-cols-2 gap-2 [&_button]:h-12">
          <Button type="button" variant={files.length ? "outline" : "default"} disabled={busy} onClick={() => cameraInput.current?.click()}>
            {busy ? <LoaderCircle className="animate-spin" /> : <Camera />} Take photo
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>
            <Upload /> Upload file
          </Button>
        </div>
      </div>
    );
  }

  const options = (groupOptions ?? field.options ?? []).filter((o) => o.trim());
  if (field.tickOnly && field.staffFill) {
    const many = field.groupMode === "any";
    const picked = Array.isArray(value) ? value : typeof value === "string" && value ? [value] : [];
    return (
      <ChoiceList
        options={options}
        picked={picked}
        many={many}
        onPick={(next) => onSave(many ? next : next[0] ?? null)}
        busy={busy}
      />
    );
  }
  if (field.tickOnly)
    return (
      <div className="grid grid-cols-2 gap-2 [&_button]:h-12">
        <Button type="button" variant={value === true ? "default" : "outline"} disabled={busy} onClick={() => onSave(true)}>
          ✓ Tick
        </Button>
        <Button type="button" variant={value === true ? "outline" : "secondary"} disabled={busy} onClick={() => onSave(false)}>
          Leave empty
        </Button>
      </div>
    );
  if (t === "RADIO" || t === "DROPDOWN")
    return (
      <ChoiceList
        options={options}
        picked={typeof value === "string" && value ? [value] : []}
        many={false}
        onPick={(next) => onSave(next[0] ?? null)}
        busy={busy}
      />
    );
  if (t === "CHECKBOX")
    return (
      <ChoiceList
        options={options}
        picked={Array.isArray(value) ? value : []}
        many
        onPick={(next) => onSave(next)}
        busy={busy}
      />
    );

  // Text-like boxes
  const isDate = Boolean(field.dateInput);
  return (
    <form
      id={ANSWER_FORM}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(text.trim() ? text.trim() : null);
      }}
    >
      {isDate ? (
        <input
          type="date"
          data-answer=""
          aria-labelledby="answer-title"
          className="h-12 w-full rounded-md border border-border px-3 text-base"
          value={toIso(text)}
          {...(field.docType ? {} : { max: new Date().toISOString().slice(0, 10) })} /* editor templates: future dates allowed (move-in) */
          onChange={(e) => setText(fromIso(e.target.value))}
          autoFocus
        />
      ) : (
        <input
          type={t === "EMAIL" ? "email" : t === "NUMBER" ? "number" : "text"}
          inputMode={t === "NUMBER" ? "decimal" : undefined}
          data-answer=""
          aria-labelledby="answer-title"
          enterKeyHint="next"
          className="h-12 w-full rounded-md border border-border px-3 text-base"
          value={text}
          placeholder={field.placeholder ?? ""}
          maxLength={field.characterLimit ?? 1000}
          onChange={(e) => setText(e.target.value)}
          autoFocus
        />
      )}
    </form>
  );
}

function ChoiceList({
  options,
  picked,
  many,
  onPick,
  busy,
}: {
  options: string[];
  picked: string[];
  many: boolean;
  onPick: (next: string[]) => void;
  busy: boolean;
}) {
  const [sel, setSel] = useState<string[]>(picked);
  const [find, setFind] = useState("");
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const listed = options.filter((o) => words.every((w) => o.toLowerCase().includes(w)));
  return (
    <form
      id={many ? ANSWER_FORM : undefined}
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (many) onPick(sel);
      }}
    >
      {options.length > 12 && (
        <input
          type="search"
          className="sticky top-0 z-10 h-12 w-full shrink-0 rounded-md border border-border bg-card px-3 text-base"
          placeholder="Search the list"
          aria-label="Search the list"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
        />
      )}
      {!listed.length && <p className="py-3 text-sm text-muted-foreground">Nothing found.</p>}
      {listed.map((o) => {
        const on = sel.includes(o);
        return (
          <button
            key={o}
            type="button"
            disabled={busy}
            onClick={() => {
              const next = many ? (on ? sel.filter((x) => x !== o) : [...sel, o]) : [o];
              setSel(next);
              if (!many) onPick(next);
            }}
            className={`flex items-center gap-3 rounded-md border px-3 py-3 text-left text-[15px] transition-colors ${on ? "border-primary bg-secondary font-medium" : "border-border hover:bg-muted"}`}
          >
            <span className={`grid h-5 w-5 shrink-0 place-items-center border ${many ? "rounded" : "rounded-full"} ${on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/50"}`}>
              {on && <span className="text-[11px] leading-none">✓</span>}
            </span>
            {o}
          </button>
        );
      })}
    </form>
  );
}
