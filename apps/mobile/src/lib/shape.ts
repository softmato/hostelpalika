/**
 * The rules behind `components/shape-editor.tsx`: a form drawn from the data
 * itself. Kept apart from the component so they run in a plain test.
 */

export type Shape = Record<string, unknown>;

export type FieldSpec = {
  /** Offers a file: a picture kept by its public address, a clip kept by its asset id, a site download (APK, video). */
  upload?: "clip" | "image" | "siteFile";
  hidden?: boolean;
  hint?: string;
  /** Overrides the label made from the key. */
  label?: string;
  multiline?: boolean;
  /** Stored in paisa, typed in rupees. */
  paisa?: boolean;
  /** An empty box means "no value" (null); this is what it says then. */
  nullable?: string;
  options?: readonly { label: string; value: string }[];
  readOnly?: boolean;
  secure?: boolean;
  /** The server leaves the key out when it is not set: draw it anyway, as this type. */
  absent?: "number" | "text";
  /** Drawn only while this answers yes for the record it sits in. */
  showIf?: (record: Shape) => boolean;
};

export type ShapeSpec = {
  /** What "Add" puts in, by the list's path. Without one the first row's shape is copied, emptied. */
  blanks?: Record<string, unknown>;
  /** By full path (`plans.monthly`) or by key alone (`monthly`); the path wins. Also the order they are drawn in. */
  fields?: Record<string, FieldSpec>;
};

export const isRecord = (value: unknown): value is Shape =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const childPath = (path: string, key: string) => (path ? `${path}.${key}` : key);

export const fieldOf = (spec: ShapeSpec, path: string, key: string): FieldSpec =>
  spec.fields?.[childPath(path, key)] ?? spec.fields?.[key] ?? {};

/** `freeDeliveryThreshold` → `Free delivery threshold`; `ROOM_REPAIR` → `Room repair`. */
export function labelOf(key: string) {
  const words = key
    .replace(/_/g, " ")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/\b(url|cta|id|faq|seo|sla|apk|pan|vat)\b/g, (word) => word.toUpperCase());

  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The keys to draw: the spec's order first, then whatever else the record holds. */
export function keysOf(record: Shape, spec: ShapeSpec, path: string) {
  const named = Object.keys(spec.fields ?? {});
  const known = named
    .map((name) => (path && name.startsWith(`${path}.`) ? name.slice(path.length + 1) : name))
    .filter((name) => !name.includes("."));
  const absent = (key: string) => spec.fields?.[childPath(path, key)]?.absent !== undefined;

  return [...new Set([...known, ...Object.keys(record)])].filter((key) => {
    const field = fieldOf(spec, path, key);

    return (key in record || absent(key)) && !field.hidden && (field.showIf?.(record) ?? true);
  });
}

/** Same keys, nothing in them. */
export function blankOf(value: unknown): unknown {
  if (Array.isArray(value)) return [];
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, blankOf(inner)]));
  if (typeof value === "number") return 0;
  if (typeof value === "boolean") return false;
  return value === null ? null : "";
}

/** What a list row is called: its own name or title, else its place in the list. */
export function rowTitle(item: unknown, index: number) {
  if (isRecord(item)) {
    for (const key of ["name", "title", "headline", "question", "label", "city", "competitor", "phone", "path", "planId", "id"]) {
      const value = item[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }

  return `Item ${index + 1}`;
}

export function moved<T>(items: readonly T[], from: number, delta: number): T[] {
  const to = from + delta;
  if (to < 0 || to >= items.length) return [...items];

  const next = [...items];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/** Ready to send: text lists lose their blank lines. Everything else goes back as it came. */
export function cleanShape<T>(value: T): T {
  if (Array.isArray(value)) {
    if (value.length > 0 && value.every((item) => typeof item === "string")) {
      return value.map((item: string) => item.trim()).filter(Boolean) as T;
    }
    return value.map((item) => cleanShape(item)) as T;
  }
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, cleanShape(inner)])) as T;
  }
  return value;
}

/** The number typed in a box; `undefined` while it is not a number yet. */
export function readNumber(text: string, field: FieldSpec): number | null | undefined {
  const raw = text.trim();
  if (!raw) return field.nullable !== undefined ? null : 0;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return undefined;
  return field.paisa ? Math.round(parsed * 100) : parsed;
}

export function writeNumber(value: number | null | undefined, field: FieldSpec) {
  if (value === null || value === undefined) return "";
  return String(field.paisa ? value / 100 : value);
}
