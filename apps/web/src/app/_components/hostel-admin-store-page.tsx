"use client";

import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { STORE_OPEN } from "@hostel/shared/constants/store";
import Image from "next/image";
import { useState, type FormEvent } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { PortalPageHeader, RoleButton, SectionCard, SoftBadge } from "@/app/_components/portal-dashboard-ui";
import { EmptyState, Input, LoadingRows } from "@/app/_components/shared-ui";
import { formatPaisa, type StoreCategory, type StoreProduct as CatalogueProduct } from "@/app/_components/store-admin-shared";
import { Glyph } from "@/components/glyph";
import { browserApi } from "@/lib/browser-api";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";

/**
 * The supply store from the hostel's side: browse, fill a basket, pay on
 * delivery, follow the order. The same calls as the app's `(store)` screens;
 * every amount on the wire is paisa. It opens on both sides with `STORE_OPEN`.
 */

/** What a shopper is told: what is left, or null when it is not counted. */
type StoreProduct = Omit<CatalogueProduct, "stockOnHand"> & { stockQuantity: number | null };
type Cart = {
  items: { lineTotal: number; limitedBy: "max" | "stock" | null; product: StoreProduct; quantity: number }[];
  totals: { deliveryFee: number; freeDeliveryRemaining: number; itemCount: number; subtotal: number; total: number };
};
type Delivery = { addressLine: string; city: string; contactName: string; note: string; phone: string };
type Order = {
  canCancel: boolean;
  createdAt?: string;
  id: string;
  items: { name: string; quantity: number; unit: string }[];
  orderNumber: string;
  status: "CANCELLED" | "CONFIRMED" | "DELIVERED" | "PACKED" | "PLACED" | "SHIPPED";
  statusLabel: string;
  total: number;
};
type Tab = "basket" | "orders" | "shop";

const CART = "/api/v1/store/cart";
const CHECKOUT = "/api/v1/store/checkout";
const ORDERS = "/api/v1/store/orders";
const ORDER_TONE = { CANCELLED: "rose", CONFIRMED: "slate", DELIVERED: "green", PACKED: "slate", PLACED: "amber", SHIPPED: "blue" } as const;

const failed = (title: string) => (error: unknown) => toast.error({ description: error instanceof Error ? error.message : undefined, title });

export function HostelAdminStorePageContent() {
  const [tab, setTab] = useState<Tab>("shop");

  if (!STORE_OPEN) {
    return (
      <div className="space-y-5">
        <PortalPageHeader title="Store" />
        <EmptyState glyph="storefront" label="The store is not open yet. We will tell you when it is." />
      </div>
    );
  }

  return <OpenStore setTab={setTab} tab={tab} />;
}

function OpenStore({ setTab, tab }: { setTab: (tab: Tab) => void; tab: Tab }) {
  const invalidate = useInvalidateResources();
  const cart = usePortalResource<{ cart: Cart }>(CART, { errorMessage: "The basket could not be loaded." });
  const [busy, setBusy] = useState<string | null>(null);
  const count = cart.data?.cart.totals.itemCount ?? 0;
  const inCart = new Map(cart.data?.cart.items.map((line) => [line.product.id, line.quantity]));

  /** The new amount of one product; 0 takes it out. */
  async function put(product: StoreProduct, quantity: number) {
    setBusy(product.id);
    try {
      await (inCart.has(product.id)
        ? browserApi(`${CART}/items/${product.id}`, { body: JSON.stringify({ quantity }), method: "PATCH" })
        : browserApi(`${CART}/items`, { body: JSON.stringify({ productId: product.id, quantity }), method: "POST" }));
      invalidate(CART, CHECKOUT);
    } catch (error) {
      failed("Basket not changed")(error);
    } finally {
      setBusy(null);
    }
  }

  const step = { busy, inCart, put };

  return (
    <div className="space-y-5">
      <PortalPageHeader description="Supplies brought to your hostel. Pay on delivery." title="Store" />
      <div aria-label="Store" className="flex gap-1.5" role="group">
        {(
          [
            ["shop", "Shop"],
            ["basket", count ? `Basket · ${count}` : "Basket"],
            ["orders", "Orders"],
          ] as const
        ).map(([value, label]) => (
          <button
            aria-pressed={tab === value}
            className={cn(
              "rounded-full border px-4 py-2 text-[13px] font-semibold transition-colors",
              tab === value ? "border-transparent bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground",
            )}
            key={value}
            onClick={() => setTab(value)}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "shop" ? <Shop {...step} /> : null}
      {tab === "basket" ? <Basket {...step} cart={cart.data?.cart} onPlaced={() => setTab("orders")} /> : null}
      {tab === "orders" ? <Orders /> : null}
    </div>
  );
}

type Step = { busy: string | null; inCart: Map<string, number>; put: (product: StoreProduct, quantity: number) => Promise<void> };

function Stepper({ busy, inCart, product, put }: Step & { product: StoreProduct }) {
  const quantity = inCart.get(product.id) ?? 0;
  const least = Math.max(product.minOrderQuantity, 1);
  const most = Math.min(product.maxOrderQuantity || Infinity, product.stockQuantity ?? Infinity);
  const waiting = busy === product.id;

  if (!product.inStock && !quantity) return <SoftBadge>Out of stock</SoftBadge>;
  if (!quantity) {
    return (
      <RoleButton disabled={waiting} onClick={() => void put(product, least)} tone="admin">
        Add
      </RoleButton>
    );
  }

  const button = "flex size-9 items-center justify-center rounded-lg border border-border hover:bg-muted disabled:opacity-40";

  return (
    <div className="flex items-center gap-2">
      <button
        aria-label={`Less ${product.name}`}
        className={button}
        disabled={waiting}
        onClick={() => void put(product, quantity <= least ? 0 : quantity - 1)}
        type="button"
      >
        <Glyph className="size-4" name={quantity <= least ? "trash" : "remove"} />
      </button>
      <span aria-live="polite" className="min-w-6 text-center text-[13.5px] font-semibold tabular-nums">
        {quantity}
      </span>
      <button
        aria-label={`More ${product.name}`}
        className={button}
        disabled={waiting || quantity >= most}
        onClick={() => void put(product, quantity + 1)}
        type="button"
      >
        <Glyph className="size-4" name="add" />
      </button>
    </div>
  );
}

function Shop(step: Step) {
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<StoreCategory | null>(null);
  // A shelf holds the first few of its kind; opening one lists them all.
  const shelves = usePortalResource<{ shelves: { category: StoreCategory; products: StoreProduct[]; total: number }[] }>(
    `/api/v1/store/shelves${search ? `?search=${encodeURIComponent(search)}` : ""}`,
    { errorMessage: "The store could not be loaded." },
  );
  const all = usePortalResource<{ products: StoreProduct[] }>(
    category
      ? `/api/v1/store/products?pageSize=60&category=${encodeURIComponent(category.slug)}${search ? `&search=${encodeURIComponent(search)}` : ""}`
      : null,
    { errorMessage: "These products could not be loaded." },
  );
  const rows = category
    ? all.data
      ? [{ category, products: all.data.products, total: all.data.products.length }]
      : null
    : (shelves.data?.shelves ?? null);

  return (
    <div className="space-y-6">
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(typed.trim());
        }}
        role="search"
      >
        <div className="min-w-0 flex-1 sm:max-w-sm">
          <Input label="Search" name="search" onChange={(event) => setTyped(event.target.value)} placeholder="Rice, mattress, bulbs…" type="search" value={typed} />
        </div>
        <RoleButton className="h-10" tone="admin" type="submit" variant="outline">
          Search
        </RoleButton>
      </form>

      {category ? (
        <RoleButton onClick={() => setCategory(null)} tone="admin" variant="outline">
          <Glyph className="size-4" name="chevron-back" /> All products
        </RoleButton>
      ) : null}

      {!rows ? (
        shelves.state === "error" || all.state === "error" ? (
          <EmptyState label={(category ? all.message : shelves.message) || "The store could not be loaded."} />
        ) : (
          <LoadingRows />
        )
      ) : rows.length === 0 ? (
        <EmptyState glyph="storefront" label={search ? "Nothing matches." : "Nothing on the shelves yet."} />
      ) : (
        rows.map((shelf) => (
          <section className="space-y-3" key={shelf.category.id}>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-heading text-[16px] font-semibold">{shelf.category.name}</h2>
              {!category && shelf.total > shelf.products.length ? (
                <button className="text-[13px] font-semibold text-primary hover:underline" onClick={() => setCategory(shelf.category)} type="button">
                  All {shelf.total}
                </button>
              ) : null}
            </div>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {shelf.products.map((product) => (
                <li className="flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card" key={product.id}>
                  <div className="relative aspect-square bg-muted">
                    {product.images[0] ? (
                      <Image alt="" className="object-cover" fill sizes="(min-width: 1024px) 20vw, 50vw" src={product.images[0].url} unoptimized />
                    ) : (
                      <Glyph className="absolute inset-0 m-auto size-8 text-muted-foreground" name="cube" />
                    )}
                  </div>
                  <div className="flex flex-1 flex-col gap-2 p-3">
                    <p className="line-clamp-2 text-[13.5px] font-semibold">{product.name}</p>
                    <p className="mt-auto text-[13px]">
                      <span className="font-semibold">{formatPaisa(product.price)}</span>
                      <span className="text-muted-foreground"> / {product.unit}</span>
                      {product.compareAtPrice && product.compareAtPrice > product.price ? (
                        <s className="ml-1.5 text-muted-foreground">{formatPaisa(product.compareAtPrice)}</s>
                      ) : null}
                    </p>
                    <Stepper {...step} product={product} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function Basket({ cart, onPlaced, ...step }: Step & { cart: Cart | undefined; onPlaced: () => void }) {
  const invalidate = useInvalidateResources();
  const empty = cart?.items.length === 0;
  const checkout = usePortalResource<{ delivery: Delivery; deliveryPromise: { arrivesText: string; cutoffText: string } }>(
    empty ? null : CHECKOUT,
    { errorMessage: "The delivery details could not be loaded." },
  );
  // Only what was typed is held, so a reload never overwrites it.
  const [edits, setEdits] = useState<Partial<Delivery>>({});
  const [placing, setPlacing] = useState(false);

  if (empty) return <EmptyState glyph="cart" label="Your basket is empty." />;
  if (!cart || !checkout.data) {
    return checkout.state === "error" ? <EmptyState label={checkout.message || "The basket could not be loaded."} /> : <LoadingRows />;
  }

  const delivery = { ...checkout.data.delivery, ...edits };
  const field = (key: keyof Delivery) => ({
    onChange: (event: { target: { value: string } }) => setEdits((current) => ({ ...current, [key]: event.target.value })),
    name: key,
    value: delivery[key],
  });

  async function place(event: FormEvent) {
    event.preventDefault();
    setPlacing(true);
    try {
      const { order } = await browserApi<{ order: Order }>(ORDERS, {
        body: JSON.stringify({ delivery, paymentMethod: "COD" }),
        method: "POST",
      });
      toast.success({ description: `${order.orderNumber}. Pay on delivery.`, title: "Order placed" });
      invalidate(CART, CHECKOUT, `${ORDERS}*`);
      onPlaced();
    } catch (error) {
      failed("Order not placed")(error);
    } finally {
      setPlacing(false);
    }
  }

  const { totals } = cart;

  return (
    <form className="grid gap-5 lg:grid-cols-[1fr_22rem]" onSubmit={place}>
      <SectionCard title={`${totals.itemCount} items`}>
        <ul className="divide-y divide-border">
          {cart.items.map((line) => (
            <li className="flex flex-wrap items-center gap-3 py-3" key={line.product.id}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-semibold">{line.product.name}</p>
                <p className="text-[12.5px] text-muted-foreground">
                  {formatPaisa(line.product.price)} / {line.product.unit}
                  {line.limitedBy === "stock" ? ` · only ${line.product.stockQuantity} left` : line.limitedBy === "max" ? ` · ${line.product.maxOrderQuantity} per order` : ""}
                </p>
              </div>
              <Stepper {...step} product={line.product} />
              <p className="w-24 text-right text-[13.5px] font-semibold tabular-nums">{formatPaisa(line.lineTotal)}</p>
            </li>
          ))}
        </ul>
      </SectionCard>
      <SectionCard description={checkout.data.deliveryPromise.cutoffText} title="Delivery">
        <div className="space-y-4">
          <Input autoComplete="name" label="Contact name" required {...field("contactName")} />
          <Input autoComplete="tel" label="Phone" required type="tel" {...field("phone")} />
          <Input label="Address" required {...field("addressLine")} />
          <Input label="City" {...field("city")} />
          <Input hint="Optional." label="Note for the courier" {...field("note")} />
          <dl className="space-y-1.5 border-t border-border pt-4 text-[13.5px]">
            {(
              [
                ["Subtotal", formatPaisa(totals.subtotal)],
                ["Delivery", totals.deliveryFee ? formatPaisa(totals.deliveryFee) : "Free"],
                ["Total", formatPaisa(totals.total)],
              ] as const
            ).map(([label, value]) => (
              <div className={cn("flex justify-between", label === "Total" && "text-[16px] font-semibold")} key={label}>
                <dt>{label}</dt>
                <dd className="tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {totals.freeDeliveryRemaining > 0 ? (
            <p className="text-[12.5px] text-muted-foreground">{formatPaisa(totals.freeDeliveryRemaining)} more for free delivery.</p>
          ) : null}
          <RoleButton className="h-11 w-full" disabled={placing || step.busy !== null} tone="admin" type="submit">
            {placing ? "Placing…" : "Place order · pay on delivery"}
          </RoleButton>
        </div>
      </SectionCard>
    </form>
  );
}

function Orders() {
  const { confirm, confirmDialog } = useConfirm();
  const invalidate = useInvalidateResources();
  const orders = usePortalResource<{ orders: Order[] }>(`${ORDERS}?pageSize=50`, { errorMessage: "The orders could not be loaded." });

  async function cancel(order: Order) {
    const yes = await confirm({ actionLabel: "Cancel order", description: `${order.orderNumber} will not be delivered.`, title: "Cancel this order?", tone: "destructive" });
    if (!yes) return;
    await browserApi(`${ORDERS}/${order.id}/cancel`, { body: "{}", method: "POST" }).then(
      () => toast.success("Order cancelled"),
      failed("Not cancelled"),
    );
    invalidate(`${ORDERS}*`);
  }

  if (!orders.data) return orders.state === "error" ? <EmptyState label={orders.message || "The orders could not be loaded."} /> : <LoadingRows />;
  if (!orders.data.orders.length) return <EmptyState glyph="receipt" label="No orders yet." />;

  return (
    <SectionCard>
      {confirmDialog}
      <ul className="divide-y divide-border">
        {orders.data.orders.map((order) => (
          <li className="flex flex-wrap items-center gap-3 py-3" key={order.id}>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-semibold">
                {order.orderNumber} <span className="font-normal text-muted-foreground">· {formatHostelDate(order.createdAt)}</span>
              </p>
              <p className="truncate text-[12.5px] text-muted-foreground">
                {order.items.map((item) => `${item.quantity} ${item.unit} ${item.name}`).join(", ")}
              </p>
            </div>
            <SoftBadge tone={ORDER_TONE[order.status]}>{order.statusLabel}</SoftBadge>
            <p className="text-[13.5px] font-semibold tabular-nums">{formatPaisa(order.total)}</p>
            {order.canCancel ? (
              <RoleButton onClick={() => void cancel(order)} tone="admin" variant="outline">
                Cancel
              </RoleButton>
            ) : null}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
