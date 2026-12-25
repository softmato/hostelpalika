import { NATIVE_PART_NAMES, NATIVE_PORTAL_NAME } from "@hostel/plans/native-brand";
import { View } from "react-native";

import { IntroHero, IntroSteps } from "@/components/intro-hero";
import { AppBar } from "@/components/ui/app-bar";
import { Card } from "@/components/ui/card";
import type { GlyphName } from "@/components/ui/glyph";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";

const PARTS: { icon: GlyphName; subtitle: string; title: string }[] = [
  { icon: "globe", subtitle: "On your own domain, or a name under ours", title: NATIVE_PORTAL_NAME },
  { icon: "phone-portrait", subtitle: "On Google Play, with your icon", title: NATIVE_PART_NAMES.android },
  { icon: "add-circle", subtitle: "On the Home Screen, with your icon", title: NATIVE_PART_NAMES.webApp },
  { icon: "mail", subtitle: "Mail from your own domain", title: NATIVE_PART_NAMES.mail },
  { icon: "receipt", subtitle: "Receipts, statements and reports", title: "Your papers" },
];

/**
 * What Native Branding is, for a hostel that does not have it: the app's side of the website's
 * `/native-branding`. No price, and nothing to buy it with or to ask for it here: Google Play
 * wants its own billing for that (docs/NATIVE_BRANDING.md I4, docs/WEB_APP_PARITY.md §5).
 */
export default function NativeBrandingScreen() {
  return (
    <Screen header={<AppBar showBack title="" />} scroll>
      <View className="gap-10 pb-6 pt-4">
        <IntroHero icon="crown" line="The portal, the app and the mail say your name." orbit={["globe", "phone-portrait", "mail"]} title="Your hostel's own app" />
        <IntroSteps
          steps={[
            { icon: "business", label: "Your name" },
            { icon: "image", label: "Your logo" },
            { icon: "color-palette", label: "Your colour" },
          ]}
        />
        <Card>
          {PARTS.map((part, index) => (
            <View key={part.title}>
              {index > 0 ? <RowDivider inset /> : null}
              <ListRow {...part} />
            </View>
          ))}
        </Card>
      </View>
    </Screen>
  );
}
