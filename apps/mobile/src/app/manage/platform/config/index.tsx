import { router } from "expo-router";

import { MenuGroup, MenuGroups, MenuRow } from "@/components/more-menu";
import { AppBar } from "@/components/ui/app-bar";
import { Screen } from "@/components/ui/screen";
import { CONFIG_GROUPS } from "@/lib/site-config-specs";

/** Website Config: every section of the public site, and the two switches screen. */
export default function WebsiteConfigScreen() {
  return (
    <Screen header={<AppBar showBack title="Website config" />} scroll>
      <MenuGroups>
        <MenuGroup title="Switches">
          <MenuRow icon="toggle" onPress={() => router.push("/manage/platform/site-config")} title="Features & announcement bar" />
        </MenuGroup>
        {CONFIG_GROUPS.map((group) => (
          <MenuGroup key={group.title} title={group.title}>
            {group.sections.map((section) => (
              <MenuRow icon={section.icon} key={section.key} onPress={() => router.push(`/manage/platform/config/${section.key}` as never)} title={section.title} />
            ))}
          </MenuGroup>
        ))}
      </MenuGroups>
    </Screen>
  );
}
