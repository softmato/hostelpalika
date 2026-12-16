import { router } from "expo-router";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { HostelSwitcher } from "@/components/hostel-switcher";
import { FLOAT_SHADOW } from "@/components/portal-shared";
import { categoryLabel, ItemAvatar, NoStockAccess, Pill, useStock } from "@/components/stock/stock-parts";
import { type ActionTile, ActionTiles } from "@/components/ui/action-grid";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Glyph, type GlyphName } from "@/components/ui/glyph";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Stagger } from "@/components/ui/layout";
import { RowDivider } from "@/components/ui/list-row";
import { Money } from "@/components/ui/money";
import { Screen } from "@/components/ui/screen";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";
import { EmptyCard, ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useResource } from "@/hooks/use-resource";
import { formatMoney } from "@/lib/format";
import {
  countGap,
  formatQty,
  namesSummary,
  type StockHome,
  type StockItem,
  usageQuery,
  usageTotals,
} from "@/lib/stock-api";

/**
 * Stock — home (docs/INVENTORY_PLAN.md).
 *
 * Three bands, top to bottom, and nothing else:
 *
 * 1. **The number** on a card straddling the green header: what the store is
 *    worth (for someone who sees money), how many items, how many low.
 * 2. **The jobs** as one grid of tiles — Use first, because it is the one done
 *    every day. A tile with something waiting carries its count.
 * 3. **What needs a tap** (goods arriving, counts to approve), then **running
 *    low**, then **everything in store**, grouped by what it is.
 *
 * Every write belongs to the building chosen in the switcher; Overall shows
 * every building at once and only reads.
 */

const STRADDLE = 34;
const SEARCH_FROM = 8;

export default function StockScreen() {
  const { colors } = useAppTheme();
  const { denied, here, home, overall, resource } = useStock();
  const [query, setQuery] = useState("");

  const items = useMemo(
    () => (home?.items ?? []).filter((item) => item.active).sort((left, right) => left.name.localeCompare(right.name)),
    [home],
  );
  const low = items.filter(isLow);
  const typed = query.trim().toLowerCase();
  const shown = typed ? items.filter((item) => item.name.toLowerCase().includes(typed)) : items;
  const groups = useMemo(() => {
    const byCategory = new Map<string, StockItem[]>();

    for (const item of shown) byCategory.set(item.category, [...(byCategory.get(item.category) ?? []), item]);

    return [...byCategory].sort((a, b) => categoryLabel(a[0]).localeCompare(categoryLabel(b[0])));
  }, [shown]);

  const header = (
    <View className="bg-background">
      <AppBar
        accent
        actions={
          <View className="flex-row items-center gap-2">
            <HostelSwitcher compact />
            <IconButton label="History" name="time" onPress={() => router.push("/stock/history")} size="sm" />
          </View>
        }
        showBack
        straddle={denied ? 0 : STRADDLE}
        subtitle={overall ? "All buildings" : here?.name}
        title="Inventory"
      />
      {denied ? null : (
        <View className="px-5" style={{ marginTop: -STRADDLE }}>
          <View className="rounded-2xl border border-border bg-card p-4" style={FLOAT_SHADOW}>
            {!home ? (
              <View className="flex-row gap-3">
                <Skeleton height={40} width="30%" />
                <Skeleton height={40} width="30%" />
                <Skeleton height={40} width="30%" />
              </View>
            ) : (
              <View className="flex-row">
                {home.money ? (
                  <>
                    <Figure label="Stock value">
                      <Money value={home.summary.stockValue ?? 0} />
                    </Figure>
                    <View className="w-px bg-border" />
                  </>
                ) : null}
                {/* Someone who sees money opens this for what is owed; everyone else for the count. */}
                {home.money ? (
                  <Figure label="You owe">
                    <Text className={(home.summary.dueTotal ?? 0) > 0 ? "text-warning" : undefined} variant="subtitle">
                      {formatMoney(home.summary.dueTotal ?? 0)}
                    </Text>
                  </Figure>
                ) : (
                  <Figure label="Items">
                    <Text variant="subtitle">{items.length}</Text>
                  </Figure>
                )}
                <View className="w-px bg-border" />
                <Figure label="Running low">
                  <Text className={low.length > 0 ? "text-destructive" : undefined} variant="subtitle">
                    {low.length}
                  </Text>
                </Figure>
              </View>
            )}
          </View>
        </View>
      )}
    </View>
  );

  if (denied) {
    return (
      <Screen header={header}>
        <NoStockAccess />
      </Screen>
    );
  }

  if (resource.error && !home) {
    return (
      <Screen header={header}>
        <ErrorState message={resource.error} onRetry={resource.reload} />
      </Screen>
    );
  }

  return (
    <Screen header={header} onRefresh={resource.refresh} refreshing={resource.refreshing} scroll>
      {!home ? (
        <View className="gap-4 pt-5">
          <Skeleton height={180} width="100%" />
          <SkeletonRows rows={5} />
        </View>
      ) : (
        <Stagger className="gap-6 pb-8 pt-5">
          <ActionTiles tiles={tilesFor(home, overall, colors)} />

          <UsedToday />

          {/* Guarded here, not inside: a Stagger slot that renders nothing still takes a gap. */}
          {!overall &&
          (!home.cookActions || home.cookActions.includes("RECEIVE")) &&
          (home.waiting.length > 0 || home.toApprove.length > 0) ? (
            <Waiting home={home} />
          ) : null}

          {low.length > 0 ? (
            <View>
              <SectionHeader
                action={<Pill color={colors.destructive} label={`${low.length} low`} />}
                subtitle="Buy these soon"
                title="Running low"
              />
              <Card padding="px-4 py-0">
                {low.map((item, index) => (
                  <View key={item.id}>
                    {index > 0 ? <RowDivider inset /> : null}
                    <StockRow home={home} item={item} />
                  </View>
                ))}
              </Card>
            </View>
          ) : null}

          {items.length === 0 ? (
            <EmptyCard
              description={
                overall
                  ? "Nothing in any building yet."
                  : home.owner
                    ? "Tap Buy when goods come, or Opening to enter what is already on the shelf."
                    : "Tap Buy when goods come."
              }
              title="No items yet"
            />
          ) : null}

          {items.length >= SEARCH_FROM ? (
            <Input
              leading={<Glyph color={colors.mutedForeground} name="search" size={18} />}
              onChangeText={setQuery}
              placeholder="Search items"
              value={query}
            />
          ) : null}

          {items.length > 0 && groups.length === 0 ? (
            <Text className="px-1" variant="muted">
              Nothing called that.
            </Text>
          ) : null}

          {/* Each group is its own step in the stagger, not one block. */}
          {groups.map(([category, rows]) => (
            <View key={category}>
              <GroupHeading
                label={categoryLabel(category)}
                value={
                  home.money
                    ? formatMoney(rows.reduce((sum, item) => sum + (item.value ?? 0), 0))
                    : `${rows.length} item${rows.length === 1 ? "" : "s"}`
                }
              />
              <Card padding="px-4 py-0">
                {rows.map((item, index) => (
                  <View key={item.id}>
                    {index > 0 ? <RowDivider inset /> : null}
                    <StockRow home={home} item={item} />
                  </View>
                ))}
              </Card>
            </View>
          ))}
        </Stagger>
      )}
    </Screen>
  );
}

function isLow(item: StockItem) {
  return item.at.some((at) => at.low);
}

function Figure({ children, label }: { children: ReactNode; label: string }) {
  return (
    <View className="flex-1 items-center gap-1 px-1">
      <Text variant="caption">{label}</Text>
      {children}
    </View>
  );
}

/** A group's name outside its card, small capitals, with its total on the right. */
function GroupHeading({ label, value }: { label: string; value: string }) {
  return (
    <View className="mb-2 flex-row items-center justify-between px-1">
      <Text className="font-semibold uppercase tracking-wider text-muted-foreground" style={{ fontSize: 11 }}>
        {label}
      </Text>
      <Text className="text-muted-foreground" style={{ fontSize: 12 }}>
        {value}
      </Text>
    </View>
  );
}

/**
 * The jobs, in the order they are done: Use every day, Buy when goods come,
 * Waste when something spoils, Count at month end. Then the doors: Send,
 * Suppliers, Reports, Opening stock. Overall only reads, so only the doors.
 */
function tilesFor(
  home: StockHome,
  overall: boolean,
  colors: { destructive: string; primary: string; success: string; warning: string },
): ActionTile[] {
  const go = (pathname: Parameters<typeof router.push>[0]) => () => router.push(pathname);
  const tiles: ActionTile[] = [];
  const kitchen = home.cookActions;

  // The kitchen sees only the tiles the owner switched on (Cook tab).
  if (kitchen) {
    const need: Record<string, string> = { buy: "BUY", count: "COUNT", use: "USE", waste: "USE" };

    return tilesFor({ ...home, cookActions: null, places: home.places.slice(0, 1) }, false, colors).filter((tile) =>
      kitchen.includes(need[tile.key] ?? ""),
    );
  }

  if (!overall) {
    tiles.push(
      { glyph: colors.primary, icon: "restaurant", key: "use", label: "Use", onPress: go("/stock/use"), tone: "brand" },
      { glyph: colors.primary, icon: "cart", key: "buy", label: "Buy", onPress: go("/stock/buy"), tone: "brand" },
      {
        glyph: colors.destructive,
        icon: "trash",
        key: "waste",
        label: "Waste",
        onPress: go({ params: { mode: "waste" }, pathname: "/stock/use" }),
        tone: "danger",
      },
      {
        badge: home.canApprove && home.toApprove.length > 0 ? home.toApprove.length : undefined,
        glyph: colors.primary,
        icon: "clipboard",
        key: "count",
        label: "Stock check",
        onPress: go("/stock/count"),
        tone: "brand",
      },
    );

    if (home.places.length > 1) {
      tiles.push({
        badge: home.waiting.length > 0 ? home.waiting.length : undefined,
        glyph: colors.primary,
        icon: "arrow-redo",
        key: "send",
        label: "Send",
        onPress: go("/stock/send"),
        tone: "brand",
      });
    }
  }

  tiles.push({
    glyph: colors.primary,
    icon: "storefront",
    key: "suppliers",
    label: "Suppliers",
    onPress: go("/stock/suppliers"),
    tone: "brand",
  });

  if (home.money) {
    tiles.push({
      glyph: colors.primary,
      icon: "bar-chart",
      key: "reports",
      label: "Reports",
      onPress: go("/stock/reports"),
      tone: "brand",
    });
  }

  if (home.owner && !overall) {
    tiles.push({
      glyph: colors.primary,
      icon: "archive",
      key: "opening",
      label: "Opening",
      onPress: go({ params: { mode: "opening" }, pathname: "/stock/buy" }),
      tone: "brand",
    });
  }

  return tiles;
}

/**
 * Today's use in one line — the number a warden opens Stock for. The kitchen's
 * taps land here as they happen; the card opens Used for the week and month.
 */
function UsedToday() {
  const { colors } = useAppTheme();
  const query = usageQuery("today");
  const resource = useResource(query.load, { cacheKey: query.key, topics: query.topics });
  const usage = resource.data ?? null;
  const totals = usage ? usageTotals(usage, null) : [];
  const value = totals.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const shown = totals.slice(0, 3).map((row) => `${row.item.name} ${formatQty(row.used, row.item.unit)}`);
  const more = totals.length - shown.length;

  return (
    <Pressable
      accessibilityRole="button"
      className="flex-row items-center gap-3 rounded-2xl border border-border bg-card p-4 active:opacity-70"
      onPress={() => router.push("/stock/usage")}
    >
      <View className="h-11 w-11 items-center justify-center rounded-xl bg-brand-soft">
        <Glyph color={colors.primary} name="today" size={21} />
      </View>
      <View className="flex-1 gap-0.5">
        <Text variant="label">Used today</Text>
        {!usage ? (
          <Skeleton height={14} width="70%" />
        ) : (
          <Text numberOfLines={2} variant="caption">
            {totals.length === 0 ? "Nothing yet · see week and month" : `${shown.join(" · ")}${more > 0 ? ` · +${more} more` : ""}`}
          </Text>
        )}
      </View>
      {usage?.money && value > 0 ? <Text className="font-amount tabular-nums" variant="label">{formatMoney(value)}</Text> : null}
      <Glyph color={colors.mutedForeground} name="chevron-forward" size={18} />
    </Pressable>
  );
}

/** Goods coming in and counts to approve: the two things another person is waiting on. */
function Waiting({ home }: { home: StockHome }) {
  const { colors } = useAppTheme();

  return (
    <View>
      <SectionHeader title="Waiting for you" />
      <View className="gap-3 rounded-2xl border border-warning bg-warning-soft p-4">
        {home.waiting.map((entry) => (
          <WaitRow
            action="Got it"
            detail={namesSummary(entry.lines)}
            icon="cube"
            iconColor={colors.warning}
            key={entry.id}
            onPress={() => router.push({ params: { id: entry.id }, pathname: "/stock/receive/[id]" })}
            title={`From ${entry.hostelName}`}
          />
        ))}
        {home.toApprove.map((entry) => {
          const off = entry.lines.filter((line) => line.systemQty !== null && line.qty !== line.systemQty);

          return (
            <WaitRow
              action="Check"
              detail={off.length === 1 ? countGap(off[0]!) : `${off.length} items different`}
              icon="clipboard"
              iconColor={colors.warning}
              key={entry.id}
              onPress={() => router.push({ params: { id: entry.id }, pathname: "/stock/entry/[id]" })}
              title={`Stock check by ${entry.recordedByName}`}
            />
          );
        })}
      </View>
    </View>
  );
}

function WaitRow({
  action,
  detail,
  icon,
  iconColor,
  onPress,
  title,
}: {
  action: string;
  detail: string;
  icon: GlyphName;
  iconColor: string;
  onPress: () => void;
  title: string;
}) {
  return (
    <View className="flex-row items-center gap-3">
      <Glyph color={iconColor} name={icon} size={24} />
      <View className="flex-1">
        <Text variant="label">{title}</Text>
        <Text numberOfLines={1} variant="caption">
          {detail}
        </Text>
      </View>
      <Button label={action} onPress={onPress} size="sm" />
    </View>
  );
}

/**
 * One item: picture, name, and how much — what is left for store goods, what
 * came this month for daily ones. A second line only when it says something:
 * low, more on the way, its value, or each building's share in Overall.
 */
function StockRow({ home, item }: { home: StockHome; item: StockItem }) {
  const { colors } = useAppTheme();
  const store = item.kind === "STORE";
  const amount = (at: StockItem["at"][number]) => (store ? at.left : at.in);
  const total = item.at.reduce((sum, at) => sum + amount(at), 0);
  const onWay = item.at.reduce((sum, at) => sum + at.onWay, 0);
  const low = isLow(item);

  const line =
    item.at.length > 1
      ? item.at
          .map((at) => `${home.places.find((place) => place.id === at.hostelId)?.name ?? "Hostel"} ${formatQty(amount(at), item.unit)}`)
          .join(" · ")
      : onWay > 0
          ? `+${formatQty(onWay, item.unit)} coming`
          : !store
            ? "Daily · came this month"
            : home.money && item.value
              ? formatMoney(item.value)
              : item.location || null;

  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-16 flex-row items-center gap-3 py-3 active:opacity-70"
      onPress={() => router.push({ params: { id: item.id }, pathname: "/stock/item/[id]" })}
    >
      <ItemAvatar item={item} />
      <View className="flex-1">
        <Text numberOfLines={1} variant="label">
          {item.name}
        </Text>
        {line ? (
          <Text numberOfLines={1} variant="caption">
            {line}
          </Text>
        ) : null}
      </View>
      {/* Low stock is the colour of the number, not a sentence (TODO.md H6). */}
      <Text
        accessibilityLabel={low ? `${formatQty(total, item.unit)}, low` : undefined}
        className={`text-right font-amount tabular-nums ${low ? "text-destructive" : ""}`}
        variant="subtitle"
      >
        {formatQty(total, item.unit)}
      </Text>
      <Glyph color={colors.mutedForeground} name="chevron-forward" size={18} />
    </Pressable>
  );
}
