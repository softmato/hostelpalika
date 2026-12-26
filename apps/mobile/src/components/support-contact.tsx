import { router } from "expo-router";
import { Linking } from "react-native";

import { MenuGroup, MenuRow } from "@/components/more-menu";
import { IconButton } from "@/components/ui/icon-button";
import { Text } from "@/components/ui/text";
import { CREDIT } from "@/constants/branding";
import { PORTAL_ROLES } from "@/constants/roles";
import { useAppSelector } from "@/hooks/redux";
import { useSiteConfig } from "@/hooks/use-site-config";
import { CLIENT, isHere } from "@/lib/client-brand";
import { whatsappUrl } from "@/lib/whatsapp";

/**
 * The website's footer contact column, shown at the foot of every More/Profile
 * tab. Tappable rather than printed: on a phone a support number is a call,
 * not a string to memorise.
 */
export function SupportContact() {
  const { identity } = useSiteConfig().config;
  // Feedback is filed against an account, so a signed-out visitor sees only the contacts.
  const signedIn = useAppSelector((state) => Boolean(state.auth.account));
  // The guide is for the portals only, and the API refuses everyone else; the web's `/guide` rule.
  const hasPortal = useAppSelector((state) => Boolean(state.auth.account && PORTAL_ROLES.has(state.auth.account.role)));
  // Up to two numbers with a note each (Website Config); the one support phone otherwise.
  const lines = identity.supportLines?.length
    ? identity.supportLines
    : identity.supportPhone
      ? [{ note: "", phone: identity.supportPhone }]
      : [];

  return (
    <>
      <MenuGroup>
        {lines.map((line) => (
          <MenuRow
            icon="logo-whatsapp"
            key={line.phone}
            // A message first — it leaves a thread both sides can scroll back through; Call sits beside it.
            onPress={() => void Linking.openURL(whatsappUrl(line.phone))}
            right={
              <IconButton
                label={`Call ${line.phone}`}
                name="call"
                size="sm"
                onPress={() => void Linking.openURL(`tel:${line.phone.replace(/[^\d+]/g, "")}`)}
              />
            }
            subtitle={line.note ? `${line.note} · WhatsApp` : "Message us on WhatsApp"}
            title={line.phone}
          />
        ))}
        {identity.supportEmail ? (
          <MenuRow
            icon="mail"
            onPress={() => void Linking.openURL(`mailto:${identity.supportEmail}`)}
            title={identity.supportEmail}
            tone="warning"
          />
        ) : null}
        {hasPortal && isHere("/guide") ? (
          <MenuRow
            icon="book"
            onPress={() => router.push("/guide")}
            subtitle="How to use the app, for your role"
            title="Guide"
          />
        ) : null}
        {signedIn ? (
          <MenuRow
            icon="chatbox"
            onPress={() => router.push("/help")}
            subtitle="Feedback, a bug, or an idea — screenshots welcome"
            title="Send feedback"
            tone="neutral"
          />
        ) : null}
        {identity.address ? (
          <MenuRow icon="location" title={identity.address} tone="neutral" />
        ) : null}
      </MenuGroup>
      {CLIENT ? <Text className="text-center" variant="caption">{CREDIT}</Text> : null}
    </>
  );
}
