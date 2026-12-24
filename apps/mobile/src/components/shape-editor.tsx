import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { Image } from "expo-image";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { Button } from "@/components/ui/button";
import { Glyph } from "@/components/ui/glyph";
import { IconButton } from "@/components/ui/icon-button";
import { FieldLabel, Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { Text } from "@/components/ui/text";
import { Toggle } from "@/components/ui/toggle";
import { useAppTheme } from "@/hooks/use-app-theme";
import { readApiError } from "@/lib/api-contract";
import { uploadPublicFile } from "@/lib/public-uploads";
import {
  blankOf,
  childPath,
  cleanShape,
  type FieldSpec,
  fieldOf,
  isRecord,
  keysOf,
  labelOf,
  moved,
  readNumber,
  rowTitle,
  type Shape,
  type ShapeSpec,
  writeNumber,
} from "@/lib/shape";
import { toastError } from "@/lib/toast";
import { uploadAsset, uploadSiteFile } from "@/lib/uploads";

/**
 * A form drawn from the record it edits: text, number, switch, choice, picture,
 * a list of lines, a list of rows. A spec names fields and orders them; a key
 * the spec does not know is still drawn, so a field added on the server reaches
 * the phone without a new screen. Every platform-owner form is this one
 * (`RecordSheet`) or a whole page of it (`manage/platform/config/[section]`).
 */
export function ShapeEditor({
  onChange,
  path = "",
  spec,
  value,
}: {
  onChange: (next: Shape) => void;
  path?: string;
  spec: ShapeSpec;
  value: Shape;
}) {
  return (
    <View className="gap-4">
      {keysOf(value, spec, path).map((key) => {
        const field = fieldOf(spec, path, key);
        const label = field.label ?? labelOf(key);

        return (
          <Field
            field={field}
            key={key}
            label={label}
            onChange={(next) => {
              const { [key]: _gone, ...rest } = value;
              // An optional field that is cleared leaves the record again.
              onChange(next === undefined ? rest : { ...value, [key]: next });
            }}
            path={childPath(path, key)}
            spec={spec}
            value={value[key]}
          />
        );
      })}
    </View>
  );
}

type FieldProps = {
  field: FieldSpec;
  label: string;
  onChange: (next: unknown) => void;
  path: string;
  spec: ShapeSpec;
  value: unknown;
};

function Field({ field, label, onChange, path, spec, value }: FieldProps) {
  if (typeof value === "boolean") {
    return (
      <View className="min-h-[44px] flex-row items-center justify-between gap-4">
        <View className="flex-1 gap-0.5">
          <Text variant="label">{label}</Text>
          {field.hint ? <Text variant="caption">{field.hint}</Text> : null}
        </View>
        <Toggle accessibilityLabel={label} disabled={field.readOnly} onChange={onChange} value={value} />
      </View>
    );
  }

  if (field.options) {
    return (
      <Select
        disabled={field.readOnly}
        hint={field.hint}
        label={label}
        onChange={onChange}
        options={field.options}
        value={typeof value === "string" ? value : null}
      />
    );
  }

  if (typeof value === "number" || field.absent === "number" || field.nullable !== undefined) {
    return <NumberField field={field} label={label} onChange={onChange} value={typeof value === "number" ? value : null} />;
  }

  if (Array.isArray(value)) {
    const isRows = value.some(isRecord) || isRecord(spec.blanks?.[path]);

    return isRows ? (
      <RowList items={value} label={label} onChange={onChange} path={path} spec={spec} />
    ) : (
      <Input
        hint={field.hint ?? "One per line."}
        label={label}
        multiline
        onChangeText={(text) => onChange(typeof value[0] === "number" ? text.split(/[\s,]+/).map(Number).filter(Number.isFinite) : text.split("\n"))}
        value={value.join("\n")}
      />
    );
  }

  const blank = spec.blanks?.[path];

  if (isRecord(value)) {
    return (
      <Fold title={label}>
        <ShapeEditor onChange={onChange} path={path} spec={spec} value={value} />
        {isRecord(blank) ? <Button label={`Remove ${label.toLowerCase()}`} onPress={() => onChange(null)} size="sm" variant="ghost" /> : null}
      </Fold>
    );
  }

  // A part the record may leave out altogether (a plan's directory badge).
  if (value === null) {
    return isRecord(blank) ? <Button icon="add" label={`Add ${label.toLowerCase()}`} onPress={() => onChange(blank)} size="sm" variant="outline" /> : null;
  }

  const text = typeof value === "string" ? value : "";

  return (
    <View className="gap-2">
      <Input
        autoCapitalize={field.secure || field.upload ? "none" : undefined}
        editable={!field.readOnly}
        hint={field.hint}
        label={label}
        multiline={field.multiline ?? text.length > 60}
        onChangeText={(next) => onChange(next === "" && field.absent ? undefined : next)}
        secure={field.secure}
        value={text}
      />
      {field.upload ? <UploadRow kind={field.upload} label={label} onChange={onChange} value={text} /> : null}
    </View>
  );
}

/** Keeps what was typed ("12.", "0.5") while it means the same number. */
function NumberField({ field, label, onChange, value }: { field: FieldSpec; label: string; onChange: (next: unknown) => void; value: number | null }) {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed !== null && (readNumber(typed, field) ?? null) === value ? typed : writeNumber(value, field);

  return (
    <Input
      editable={!field.readOnly}
      hint={field.hint}
      keyboardType="decimal-pad"
      label={label}
      onChangeText={(text) => {
        const next = readNumber(text, field);
        if (next === undefined) return;
        setTyped(text);
        onChange(text.trim() === "" && field.absent ? undefined : next);
      }}
      placeholder={field.nullable ?? "0"}
      value={shown}
    />
  );
}

function UploadRow({ kind, label, onChange, value }: { kind: "clip" | "image" | "siteFile"; label: string; onChange: (next: string) => void; value: string }) {
  const [busy, setBusy] = useState(false);

  async function pick() {
    setBusy(true);
    try {
      if (kind === "siteFile") {
        const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
        const file = picked.canceled ? null : picked.assets[0];
        if (file) onChange(await uploadSiteFile(file, label));
        return;
      }

      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: [kind === "clip" ? "videos" : "images"], quality: 0.9 });
      const asset = picked.canceled ? null : picked.assets[0];
      if (!asset) return;

      onChange(
        kind === "clip"
          ? await uploadAsset(asset, { accessLevel: "PUBLIC", label })
          : (await uploadPublicFile(asset, { label, visibility: "public" })).url,
      );
    } catch (error) {
      toastError("Upload failed", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="flex-row items-center gap-3">
      {value && kind === "image" ? <Image contentFit="cover" source={{ uri: value }} style={{ borderRadius: 12, height: 56, width: 56 }} /> : null}
      <Button icon="upload" label={value ? "Replace" : "Upload"} loading={busy} onPress={() => void pick()} size="sm" variant="outline" />
      {value ? <Button label="Remove" onPress={() => onChange("")} size="sm" variant="ghost" /> : null}
    </View>
  );
}

/** A heading that opens: only what is being edited is on screen. */
function Fold({ children, title }: { children: ReactNode; title: string }) {
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);

  return (
    <View className="border-t border-border/60">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-[48px] flex-row items-center justify-between gap-3 active:opacity-70"
        onPress={() => setOpen(!open)}
      >
        <Text className="flex-1" numberOfLines={open ? undefined : 1} variant="label">
          {title}
        </Text>
        <Glyph color={colors.mutedForeground} name={open ? "chevron-up" : "chevron-down"} size={18} />
      </Pressable>
      {open ? <View className="pb-4 pl-3">{children}</View> : null}
    </View>
  );
}

function RowList({ items, label, onChange, path, spec }: { items: unknown[]; label: string; onChange: (next: unknown) => void; path: string; spec: ShapeSpec }) {
  const blank = spec.blanks?.[path] ?? (items[0] === undefined ? undefined : blankOf(items[0]));

  return (
    <View>
      <View className="flex-row items-center justify-between pb-1">
        <FieldLabel>{items.length ? `${label} · ${items.length}` : label}</FieldLabel>
        {blank === undefined ? null : (
          <Button icon="add" label="Add" onPress={() => onChange([...items, blank])} size="sm" variant="ghost" />
        )}
      </View>
      {items.map((item, index) => (
        <Fold key={index} title={rowTitle(item, index)}>
          <View className="gap-3">
            {isRecord(item) ? (
              <ShapeEditor
                onChange={(next) => onChange(items.map((row, at) => (at === index ? next : row)))}
                path={path}
                spec={spec}
                value={item}
              />
            ) : null}
            <View className="flex-row justify-end gap-1">
              <IconButton label="Move up" name="arrow-up" onPress={() => onChange(moved(items, index, -1))} />
              <IconButton label="Move down" name="arrow-down" onPress={() => onChange(moved(items, index, 1))} />
              <IconButton label="Remove" name="trash" onPress={() => onChange(items.filter((_, at) => at !== index))} />
            </View>
          </View>
        </Fold>
      ))}
    </View>
  );
}

/**
 * One record in a sheet. Mounted fresh for each record by its `key`, so an edit
 * abandoned on one never shows up on the next. The server's own refusal is shown
 * above the button, where the eye already is.
 */
export function RecordSheet({
  note,
  onClose,
  onSave,
  open,
  record,
  saveLabel = "Save",
  spec,
  title,
}: {
  note?: string;
  onClose: () => void;
  /** Throws to keep the sheet open with the reason. */
  onSave: (next: Shape) => Promise<unknown>;
  open: boolean;
  record: Shape;
  saveLabel?: string;
  spec: ShapeSpec;
  title: string;
}) {
  return (
    <Sheet onClose={onClose} open={open} tall title={title}>
      {open ? <RecordForm note={note} onClose={onClose} onSave={onSave} record={record} saveLabel={saveLabel} spec={spec} /> : null}
    </Sheet>
  );
}

function RecordForm({ note, onClose, onSave, record, saveLabel, spec }: { note?: string; onClose: () => void; onSave: (next: Shape) => Promise<unknown>; record: Shape; saveLabel: string; spec: ShapeSpec }) {
  const [draft, setDraft] = useState(record);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    try {
      await onSave(cleanShape(draft));
      onClose();
    } catch (caught) {
      setError(readApiError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="gap-5 pb-2">
      {note ? <Text variant="muted">{note}</Text> : null}
      <ShapeEditor onChange={setDraft} spec={spec} value={draft} />
      {error ? (
        <Text accessibilityLiveRegion="polite" className="text-sm text-destructive">
          {error}
        </Text>
      ) : null}
      <Button label={saveLabel} loading={busy} onPress={() => void save()} />
    </View>
  );
}
