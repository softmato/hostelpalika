import { router } from "expo-router";
import { useState } from "react";

import { AdminSearchBar } from "@/components/admin-search-bar";
import { AppRows, MenuGroup, MenuGroups, MenuProfile, MenuRow, MenuSearch, SignOutRow } from "@/components/more-menu";
import { PersonAvatar } from "@/components/ui/avatar";
import { Screen } from "@/components/ui/screen";
import { readableRole } from "@/constants/roles";
import { useAppSelector } from "@/hooks/redux";

export default function TeamMoreScreen() {
  const account = useAppSelector((state) => state.auth.account);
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
          <MenuGroup title="Work">
            <MenuRow icon="add" onPress={go("/team/register")} title="Register a hostel" />
            <MenuRow icon="clipboard" onPress={go("/team/sheet")} title="Hostel sheet" />
            <MenuRow icon="search" onPress={go("/hostels")} title="Explore hostels" tone="neutral" />
          </MenuGroup>
          <AppRows />
          <SignOutRow />
        </MenuGroups>
      </MenuSearch>
    </Screen>
  );
}
