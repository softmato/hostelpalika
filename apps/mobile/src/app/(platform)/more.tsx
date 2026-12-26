import { router } from "expo-router";
import { useState } from "react";

import { AdminSearchBar } from "@/components/admin-search-bar";
import { SYSTEM_TILES } from "@/components/platform-system";
import { AppRows, MenuGroup, MenuGroups, MenuProfile, MenuRow, MenuSearch, SignOutRow } from "@/components/more-menu";
import { PersonAvatar } from "@/components/ui/avatar";
import { Screen } from "@/components/ui/screen";
import { readableRole } from "@/constants/roles";
import { useAppSelector } from "@/hooks/redux";
import { usePlatformOwner } from "@/hooks/use-platform-owner";
import { prefetchCommunity } from "@/lib/community-queries";

/**
 * More — every platform door with a native screen, grouped the way the owner
 * works (`PLATFORM_NAV` groups, reordered): hostels, people, money, the inbox
 * of things users sent, the website, the server. Then account, App lock and
 * sign-out from `AppRows`. A row that opened the browser is what
 * `no-browser-handoffs` retired.
 */
export default function PlatformMoreScreen() {
  const account = useAppSelector((state) => state.auth.account);
  const owner = usePlatformOwner();
  const [search, setSearch] = useState("");
  const go = (href: string) => () => router.push(href as never);

  return (
    <Screen header={<AdminSearchBar onQueryChange={setSearch} placeholder="Search" query={search} title="More" />} insideTabs scroll>
      <MenuSearch query={search}>
        <MenuProfile
          avatar={<PersonAvatar image={account?.image} name={account?.name} size="xl" />}
          lines={[account?.email ?? account?.phone, account ? readableRole(account.role) : null]}
          title={account?.name ?? "Your account"}
        />
        <MenuGroups>
          <MenuGroup title="Hostels">
            <MenuRow icon="hostel" onPress={go("/(platform)/approvals")} title="Approvals & listings" />
            {owner ? <MenuRow icon="globe" onPress={go("/manage/platform/native-branding")} title="Native Branding" /> : null}
            {owner ? <MenuRow icon="key" onPress={go("/manage/platform/support")} title="Support" /> : null}
            {owner ? <MenuRow icon="log-out" onPress={go("/manage/platform/hostel-leaves")} title="Hostel leaves" tone="danger" /> : null}
            <MenuRow icon="flag" onPress={go("/manage/platform/listing-flags")} title="Abuse flags" tone="warning" />
            <MenuRow icon="search" onPress={go("/hostels")} title="Explore hostels" tone="neutral" />
            <MenuRow icon="book" onPress={go("/guide")} title="Guide" tone="neutral" />
          </MenuGroup>
          <MenuGroup title="People">
            <MenuRow icon="people" onPress={go("/manage/platform/users")} title="Users" />
            {owner ? <MenuRow icon="shield-checkmark" onPress={go("/manage/platform/admins")} title="Platform admins" /> : null}
            {owner ? <MenuRow icon="briefcase" onPress={go("/manage/platform/team")} title="Field team" /> : null}
            <MenuRow icon="build" onPress={go("/manage/platform/providers")} title="Service providers" />
            {owner ? <MenuRow icon="person-remove" onPress={go("/manage/platform/account-deletions")} title="Account deletions" tone="danger" /> : null}
          </MenuGroup>
          <MenuGroup title="Money">
            <MenuRow icon="wallet" onPress={go("/(platform)/money")} title="Payment proofs & field cash" />
            {owner ? <MenuRow icon="bed" onPress={go("/manage/platform/bookings")} title="Bookings, refunds & payouts" /> : null}
            <MenuRow icon="card" onPress={go("/manage/platform/hostel-plans")} title="Hostel plans" />
            <MenuRow icon="receipt" onPress={go("/manage/platform/plan-billing")} title="Plan billing" />
            {owner ? <MenuRow icon="cart" onPress={go("/manage/platform/store-orders")} title="Store orders" /> : null}
            {owner ? <MenuRow icon="storefront" onPress={go("/manage/platform/store")} title="Supply store" /> : null}
            {owner ? <MenuRow icon="gift" onPress={go("/manage/platform/offer-program")} title="Offer program" /> : null}
            {owner ? <MenuRow icon="pricetag" onPress={go("/manage/platform/referrals")} title="Referrals & coupons" /> : null}
          </MenuGroup>
          <MenuGroup title="Inbox">
            <MenuRow icon="chatbubbles" onPress={go("/manage/platform/feedback")} title="Feedback" />
            <MenuRow icon="star" onPress={go("/manage/platform/reviews")} title="Reviews" tone="warning" />
            <MenuRow icon="chatbox-alert" onPress={go("/manage/platform/complaints")} title="Complaints" tone="warning" />
            <MenuRow icon="chatbox-alert" onPress={go("/manage/platform/community-reports")} title="Community reports" tone="warning" />
            <MenuRow icon="chatbubbles" onPress={go("/community")} onPressIn={prefetchCommunity} title="Community" tone="neutral" />
          </MenuGroup>
          {owner ? (
            <MenuGroup title="Website & push">
              <MenuRow icon="globe" onPress={go("/manage/platform/config")} title="Website config" />
              <MenuRow icon="megaphone" onPress={go("/manage/platform/announcements")} title="Announcements" />
              <MenuRow icon="notifications" onPress={go("/manage/platform/push")} title="Push notifications" />
              <MenuRow icon="ribbon" onPress={go("/manage/platform/sponsors")} title="Sponsors" />
            </MenuGroup>
          ) : null}
          <MenuGroup title="System">
            <MenuRow icon="stats-chart" onPress={go("/manage/platform/reports")} title="Reports" />
            {owner
              ? SYSTEM_TILES.map((tile) => (
                  <MenuRow icon={tile.icon} key={tile.href} onPress={() => router.push(tile.href)} title={tile.label} tone="neutral" />
                ))
              : null}
            {owner ? <MenuRow icon="settings" onPress={go("/manage/platform/operations")} title="Platform settings" tone="neutral" /> : null}
            <MenuRow icon="shield-checkmark" onPress={go("/manage/platform/audit-log")} title="Audit log" tone="neutral" />
          </MenuGroup>
          <AppRows />
          <SignOutRow />
        </MenuGroups>
      </MenuSearch>
    </Screen>
  );
}
