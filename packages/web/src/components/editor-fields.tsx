import type { ReactNode } from "react";

export function NameAndDescriptionFields({ name, description, onNameChange, onDescriptionChange }: {
  name: string;
  description: string;
  onNameChange(value: string): void;
  onDescriptionChange(value: string): void;
}) {
  return <div className="@container">
    <div className="grid gap-4 @lg:grid-cols-[1fr_2fr]">
      <label className="min-w-0 text-xs font-medium">Name
        <input required className="settings-input" value={name} onChange={event => onNameChange(event.target.value)} />
      </label>
      <label className="min-w-0 text-xs font-medium">Description
        <input required className="settings-input" value={description} onChange={event => onDescriptionChange(event.target.value)} />
      </label>
    </div>
  </div>;
}

export function InstructionsField({ value, onChange, required, maxLength }: {
  value: string;
  onChange(value: string): void;
  required?: boolean;
  maxLength?: number;
}) {
  return <label className="block text-xs font-medium">Instructions
    <textarea aria-label="Instructions" className="settings-input resize-y" rows={9} required={required} maxLength={maxLength}
      value={value} onChange={event => onChange(event.target.value)} />
  </label>;
}

export function EditorActions({ archive, children }: { archive?: ReactNode; children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-4">
    {archive ? <div className="mr-auto">{archive}</div> : null}
    <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
  </div>;
}
