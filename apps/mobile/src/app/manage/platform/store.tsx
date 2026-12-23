import { useState } from "react";
import { View } from "react-native";

import { Figures, Quiet, Rows, TintRow } from "@/components/platform-ui";
import { RecordSheet } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { Toggle } from "@/components/ui/toggle";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import {
  deleteCategory,
  deleteProduct,
  getStoreSettings,
  listOwnerCategories,
  listOwnerProducts,
  type OwnerCategory,
  type OwnerProduct,
  saveCategory,
  saveProduct,
  saveStoreSettings,
  slugify,
} from "@/lib/platform-owner-api";
import type { Shape, ShapeSpec } from "@/lib/shape";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * The supply store's catalogue: products, the departments they sit in, and what
 * delivery costs (web `platform-store-page`). Orders are their own screen.
 */

type Tab = "categories" | "products" | "settings";
type Editing = { id: string | null; kind: Tab; record: Shape; title: string };

const rupees = (paisa: number) => formatMoney(paisa / 100);

const NEW_PRODUCT: Shape = {
  categoryId: "",
  compareAtPrice: null,
  description: "",
  images: [],
  isActive: true,
  isFeatured: false,
  maxOrderQuantity: 0,
  minOrderQuantity: 1,
  name: "",
  price: 0,
  slug: "",
  stockQuantity: 0,
  summary: "",
  tags: [],
  trackStock: false,
  unit: "piece",
};

const NEW_CATEGORY: Shape = { icon: "cube", imageUrl: "", isActive: true, name: "", priority: 0, slug: "" };

const productSpec = (categories: readonly OwnerCategory[]): ShapeSpec => ({
  blanks: { images: { url: "" } },
  fields: {
    name: {},
    categoryId: { label: "Department", options: categories.map((row) => ({ label: row.name, value: row.id })) },
    price: { label: "Price (Rs)", paisa: true },
    compareAtPrice: { hint: "Struck through beside the price.", label: "Old price (Rs)", nullable: "None", paisa: true },
    unit: { hint: "piece, kg, set…" },
    summary: { hint: "One line on the card." },
    description: { multiline: true },
    images: { label: "Photos" },
    "images.url": { label: "Photo", upload: "image" },
    "images.assetId": { hidden: true },
    isActive: { label: "Live in the shop" },
    isFeatured: { label: "Featured" },
    trackStock: { label: "Track stock" },
    stockQuantity: { label: "In stock", showIf: (row) => row.trackStock === true },
    minOrderQuantity: { label: "Smallest order" },
    maxOrderQuantity: { hint: "0 means no limit.", label: "Largest order" },
    tags: {},
    slug: { hint: "Empty builds one from the name.", label: "Handle" },
  },
});

const CATEGORY_SPEC: ShapeSpec = {
  fields: {
    name: {},
    icon: { hint: "bed, water, restaurant, cube…" },
    imageUrl: { hint: "Optional. The icon shows without one.", label: "Tile image", upload: "image" },
    priority: { hint: "Higher shows first." },
    isActive: { label: "Shown in the shop" },
    slug: { hint: "Empty builds one from the name.", label: "Handle" },
  },
};

const SETTINGS_SPEC: ShapeSpec = {
  fields: {
    deliveryFee: { hint: "On every order under the free-delivery line.", label: "Delivery fee (Rs)", paisa: true },
    freeDeliveryThreshold: { hint: "0 turns the rule off. It does not make delivery free.", label: "Free delivery over (Rs)", paisa: true },
    maxOrderTotal: { hint: "Orders above this are refused.", label: "Single-order limit (Rs)", paisa: true },
    deliveryEstimate: { hint: "Printed under the total at checkout." },
    deliverySchedule: { label: "Delivery times" },
    morningCutoffHour: { hint: "Nepal time, 0–23.", label: "Morning cutoff" },
    eveningCutoffHour: { hint: "Nepal time, 0–23.", label: "Evening cutoff" },
    morningArrivalText: { label: "Before the evening cutoff, arrives" },
    eveningArrivalText: { label: "After the evening cutoff, arrives" },
    closedMessage: { hint: "Shown while the store is closed." },
    currency: { hidden: true },
    cutoffCopy: { hidden: true },
    isOpen: { hidden: true },
    timezone: { hidden: true },
  },
};

const productRecord = (row: OwnerProduct): Shape => ({
  ...Object.fromEntries(Object.keys(NEW_PRODUCT).map((key) => [key, row[key as keyof OwnerProduct]])),
  stockQuantity: row.stockOnHand,
});

const productPayload = (row: Shape): Shape => ({
  ...row,
  images: (row.images as { assetId?: string; url?: string }[])
    .filter((image) => image.assetId || image.url)
    .map((image) => (image.assetId ? { assetId: image.assetId } : { url: image.url })),
  minOrderQuantity: Math.max(1, Number(row.minOrderQuantity)),
  slug: row.slug || slugify(String(row.name)),
  unit: row.unit || "piece",
});

export default function StoreCatalogueScreen() {
  const [tab, setTab] = useState<Tab>("products");
  const products = useResource(listOwnerProducts, { cacheKey: "platform:store:products" });
  const categories = useResource(listOwnerCategories, { cacheKey: "platform:store:categories" });
  const settings = useResource(getStoreSettings, { cacheKey: "platform:store:settings" });
  const [open, setOpen] = useState<OwnerProduct | null>(null);
  const [department, setDepartment] = useState<OwnerCategory | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const items = products.data ?? [];
  const departments = categories.data ?? [];

  const refresh = () => {
    products.refresh();
    categories.refresh();
    settings.refresh();
  };

  async function run(work: () => Promise<unknown>, done: string) {
    setOpen(null);
    setDepartment(null);
    try {
      await work();
      toastSuccess(done);
      refresh();
    } catch (error) {
      toastError("Not saved", readApiError(error));
    }
  }

  async function save(next: Shape) {
    if (editing?.kind === "settings") await saveStoreSettings(next);
    else if (editing?.kind === "categories") await saveCategory(editing.id, { ...next, slug: next.slug || slugify(String(next.name)) });
    else await saveProduct(editing?.id ?? null, productPayload(next));
    refresh();
  }

  const add = () =>
    setEditing(
      tab === "categories"
        ? { id: null, kind: "categories", record: NEW_CATEGORY, title: "New department" }
        : { id: null, kind: "products", record: { ...NEW_PRODUCT, categoryId: departments[0]?.id ?? "" }, title: "New product" },
    );

  return (
    <Screen
      header={
        <AppBar
          actions={tab === "settings" ? undefined : <Button icon="add" label="Add" onPress={add} size="sm" variant="ghost" />}
          showBack
          title="Supply store"
        />
      }
      onRefresh={refresh}
      refreshing={products.refreshing}
      scroll
    >
      <View className="gap-5 pt-2">
        <Figures
          items={[
            { label: "Live products", loading: products.loading, tone: "success", value: items.filter((row) => row.isActive).length },
            { label: "Departments", loading: categories.loading, value: departments.length },
            {
              label: "Out of stock",
              loading: products.loading,
              tone: "warning",
              value: items.filter((row) => row.trackStock && row.stockOnHand <= 0).length,
            },
          ]}
        />
        <Segmented
          onChange={setTab}
          options={[
            { label: "Products", value: "products" },
            { label: "Departments", value: "categories" },
            { label: "Delivery", value: "settings" },
          ]}
          value={tab}
        />

        {tab === "products" ? (
          products.loading ? (
            <SkeletonRows rows={6} />
          ) : products.error ? (
            <ErrorState message={products.error} onRetry={products.reload} />
          ) : items.length === 0 ? (
            <Quiet icon="cart" tone="neutral">
              Nothing in the shop yet. Add a department first, then a product.
            </Quiet>
          ) : (
            <Rows>
              {items.map((row) => (
                <TintRow
                  icon={row.images.length ? "cube" : "image-off"}
                  key={row.id}
                  onPress={() => setOpen(row)}
                  subtitle={[
                    row.categoryName || "No department",
                    row.trackStock ? (row.stockOnHand <= 0 ? "Out of stock" : `${row.stockOnHand} in stock`) : null,
                    row.isActive ? null : "Hidden",
                    row.images.length ? null : "No photo",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  title={row.name}
                  tone={!row.isActive ? "neutral" : row.trackStock && row.stockOnHand <= 0 ? "warning" : "success"}
                  value={rupees(row.price)}
                />
              ))}
            </Rows>
          )
        ) : null}

        {tab === "categories" ? (
          categories.loading ? (
            <SkeletonRows rows={5} />
          ) : categories.error ? (
            <ErrorState message={categories.error} onRetry={categories.reload} />
          ) : departments.length === 0 ? (
            <Quiet icon="grid" tone="neutral">
              No department yet.
            </Quiet>
          ) : (
            <Rows>
              {departments.map((row) => (
                <TintRow
                  icon="grid"
                  key={row.id}
                  onPress={() => setDepartment(row)}
                  subtitle={`${row.productCount} ${row.productCount === 1 ? "product" : "products"}${row.isActive ? "" : " · Hidden"}`}
                  title={row.name}
                  tone={row.isActive ? "brand" : "neutral"}
                />
              ))}
            </Rows>
          )
        ) : null}

        {tab === "settings" ? (
          settings.loading ? (
            <SkeletonRows rows={5} />
          ) : settings.error || !settings.data ? (
            <ErrorState message={settings.error ?? "Could not load."} onRetry={settings.reload} />
          ) : (
            <View className="gap-4">
              <View className="min-h-[44px] flex-row items-center justify-between gap-4">
                <View className="flex-1">
                  <Text variant="label">Store is open</Text>
                  <Text variant="caption">Closed stops new orders.</Text>
                </View>
                <Toggle
                  accessibilityLabel="Store is open"
                  onChange={(next) => void run(() => saveStoreSettings({ isOpen: next }), next ? "Store open" : "Store closed")}
                  value={settings.data.isOpen}
                />
              </View>
              <View>
                <FactRow label="Delivery fee" value={rupees(Number(settings.data.deliveryFee))} />
                <FactRow
                  label="Free delivery over"
                  value={Number(settings.data.freeDeliveryThreshold) ? rupees(Number(settings.data.freeDeliveryThreshold)) : "Off"}
                />
                <FactRow label="Single-order limit" value={rupees(Number(settings.data.maxOrderTotal))} />
                <FactRow label="Estimate" value={String(settings.data.deliveryEstimate || "—")} />
              </View>
              <Button
                icon="pencil"
                label="Edit"
                onPress={() => setEditing({ id: "settings", kind: "settings", record: settings.data!, title: "Delivery and fees" })}
                variant="outline"
              />
            </View>
          )
        ) : null}
      </View>

      <Sheet onClose={() => setOpen(null)} open={open !== null} title={open?.name ?? ""}>
        {open ? (
          <View className="pb-2">
            <TintRow
              icon="pencil"
              onPress={() => {
                setEditing({ id: open.id, kind: "products", record: productRecord(open), title: "Edit product" });
                setOpen(null);
              }}
              title="Edit"
            />
            <TintRow
              icon={open.isActive ? "eye-off" : "eye"}
              onPress={() => void run(() => saveProduct(open.id, { isActive: !open.isActive }), open.isActive ? "Hidden" : "Live")}
              title={open.isActive ? "Hide" : "Make live"}
            />
            <TintRow
              icon="trash"
              onPress={() => {
                const row = open;
                setOpen(null);
                openConfirm({
                  confirmLabel: "Delete",
                  destructive: true,
                  message: "It leaves the shop and every open cart. Orders already placed keep it.",
                  onConfirm: () => run(() => deleteProduct(row.id), "Product deleted"),
                  title: `Delete ${row.name}?`,
                });
              }}
              title="Delete"
              tone="danger"
            />
          </View>
        ) : null}
      </Sheet>

      <Sheet onClose={() => setDepartment(null)} open={department !== null} title={department?.name ?? ""}>
        {department ? (
          <View className="pb-2">
            <TintRow
              icon="pencil"
              onPress={() => {
                setEditing({
                  id: department.id,
                  kind: "categories",
                  record: Object.fromEntries(Object.keys(NEW_CATEGORY).map((key) => [key, department[key as keyof OwnerCategory]])),
                  title: "Edit department",
                });
                setDepartment(null);
              }}
              title="Edit"
            />
            <TintRow
              icon="trash"
              onPress={() => {
                const row = department;
                setDepartment(null);
                openConfirm({
                  confirmLabel: "Delete",
                  destructive: true,
                  message: "A department that still holds products cannot be deleted. Hide it instead.",
                  onConfirm: () => run(() => deleteCategory(row.id), "Department deleted"),
                  title: `Delete ${row.name}?`,
                });
              }}
              title="Delete"
              tone="danger"
            />
          </View>
        ) : null}
      </Sheet>

      <RecordSheet
        key={`${editing?.kind}:${editing?.id}`}
        onClose={() => setEditing(null)}
        onSave={save}
        open={editing !== null}
        record={editing?.record ?? {}}
        spec={editing?.kind === "settings" ? SETTINGS_SPEC : editing?.kind === "categories" ? CATEGORY_SPEC : productSpec(departments)}
        title={editing?.title ?? ""}
      />
    </Screen>
  );
}
