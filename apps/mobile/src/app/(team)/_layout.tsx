import { RoleTabs, type TabDef } from "@/components/role-tabs";

/** The field agent's shell: their hostels, their salary, their account (web `TEAM_NAV`). */
const TABS: readonly TabDef[] = [
  { icon: "hostel", label: "Desk", name: "index" },
  { icon: "wallet", label: "Wallet", name: "wallet" },
  { icon: "grid", label: "More", name: "more" },
];

export default function TeamLayout() {
  return <RoleTabs accent="PLATFORM" tabs={TABS} />;
}
