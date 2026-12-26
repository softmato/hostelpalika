import { BRAND_COLOR, readableBrandColor } from "@hostel/brand/themes";
import { hasNativePart, isOurNativeAddress, NATIVE_FINAL_LOOK, NATIVE_INCLUDED_NAMES, NATIVE_PART_NAMES, NATIVE_PARTS, nativeChanges, nativePackageNames, nativeProgress, nativeSettingUp } from "@hostel/plans/native-brand";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { NativeNews, NativeProgress, NativeWorkList } from "@/components/native-progress";
import { AppBar } from "@/components/ui/app-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { ListRow } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonCard } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { prepareEvidenceForUpload } from "@/lib/evidence-image";
import {
  addOwnTesters,
  type AddressCheck,
  approveOwnBrand,
  checkOwnAddress,
  checkOwnMail,
  type DnsRecord,
  getOwnNative,
  NATIVE_STATES,
  type NativeLook,
  OWN_NATIVE_KEY,
  type OwnNative,
  type OwnNativeBrand,
  removeOwnTester,
  saveOwnLook,
  tellOwnProblem,
} from "@/lib/native-branding-api";
import { toastError, toastSuccess } from "@/lib/toast";
import { uploadAsset } from "@/lib/uploads";
import { PLATFORM_SITE_URL } from "@hostel/brand/brand";

/**
 * Settings → Native Branding: where the hostel's own app and address stand, and the parts
 * of the setup that are the owner's. No price and no paying here: that is the website's.
 */
export default function NativeBrandingScreen() {
  const dates = useDates();
  const native = useResource<OwnNative>(getOwnNative, { cacheKey: OWN_NATIVE_KEY });
  const setBrand = (brand: OwnNativeBrand) => native.setData((now) => ({ ...now, brand }));
  const [draft, setDraft] = useState<NativeLook | null>(null);
  const [saving, setSaving] = useState(false);

  const header = <AppBar accent centerTitle showBack title="Native Branding" />;
  const brand = native.data?.brand;
  const request = native.data?.request;

  if (native.loading) {
    return (
      <Screen header={header}>
        <SkeletonCard rows={4} />
      </Screen>
    );
  }

  if (native.error || !brand) {
    return (
      <Screen header={header}>
        {native.error ? (
          <ErrorState message={native.error} onRetry={native.refresh} />
        ) : request ? (
          <View className="gap-5 pt-1">
            <Card>
              <FactRow label="Name" value={request.name} />
              <FactRow label="Package" value={nativePackageNames(request.parts).join(", ")} />
              <FactRow label="Sent" value={dates.date(request.sentAt)} />
            </Card>
            <View>
              <SectionHeader title="What happens next" />
              <Card>
                <NativeProgress steps={nativeProgress({ agreement: null, parts: request.parts, sent: true, state: "SETUP" }, true)} />
              </Card>
            </View>
          </View>
        ) : (
          <EmptyState icon="globe" title="Your hostel does not have Native Branding yet" />
        )}
      </Screen>
    );
  }

  const look = draft ?? brand.look;
  const set = (part: Partial<NativeLook>) => setDraft({ ...look, ...part });
  const known = BRAND_COLOR.test(look.color);
  const nearest = known ? readableBrandColor(look.color) : look.color;
  const wrongColor = look.color !== "" && nearest !== look.color ? `White text cannot be read on this. Use ${nearest}.` : !known && look.color !== "" ? "Use a colour like #7a1f2b." : null;
  const state = NATIVE_STATES[brand.state];
  // Built with this look: a change of it has a price, which is the website's.
  const built = brand.state !== "SETUP";
  const change = brand.change?.package ?? request;
  const more = NATIVE_PARTS.filter((part) => !hasNativePart(brand.parts, part)).map((part) => NATIVE_PART_NAMES[part]);

  async function save() {
    setSaving(true);
    try {
      const { color, iconAssetId, logoAssetId, supportEmail, supportPhone } = look;
      const contact = { supportEmail: supportEmail.trim(), supportPhone: supportPhone.trim() };
      setBrand(await saveOwnLook(built ? contact : { color, iconAssetId, logoAssetId, ...contact }));
      setDraft(null);
      toastSuccess("Saved");
    } catch (error) {
      toastError("Could not save", readApiError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen
      footer={
        draft ? (
          <View className="flex-row gap-2">
            <Button className="flex-1" label="Discard" onPress={() => setDraft(null)} variant="outline" />
            <Button className="flex-[2]" disabled={wrongColor !== null} label="Save" loading={saving} onPress={() => void save()} />
          </View>
        ) : null
      }
      header={header}
      onRefresh={native.refresh}
      refreshing={native.refreshing}
      scroll
    >
      <View className="gap-5 pt-1">
        {change ? (
          <Card className="gap-2">
            <Text className="font-semibold text-foreground">The change you asked for</Text>
            {nativeChanges(brand, change).map((one) => (
              <Text key={one}>{one}</Text>
            ))}
            <Text variant="caption">
              {!brand.change || request
                ? "We look at it and contact you soon. Until you say yes, everything stays as it is."
                : brand.change.agreed
                  ? "You said yes. The last steps are on the website, in Settings."
                  : "We have answered. Say yes or no on the website, in Settings."}
            </Text>
          </Card>
        ) : null}
        {nativeSettingUp(brand.state) ? (
          <>
            <Card>
              <NativeProgress action={brand.state === "PREVIEW" ? (brand.approved || brand.testOver ? null : <Trial brand={brand} onChanged={setBrand} />) : brand.work?.length && nativeProgress(brand, true).some(({ key, state }) => key === "work" && state === "now") ? <NativeWorkList work={brand.work} /> : null} steps={nativeProgress(brand, true)} />
            </Card>
            {brand.updates?.length ? (
              <View>
                <SectionHeader title="News from us" />
                <Card>
                  <NativeNews news={brand.updates} />
                </Card>
              </View>
            ) : null}
            {brand.state === "OPEN" ? null : <Testers brand={brand} onChanged={setBrand} />}
          </>
        ) : null}
        <Card>
          <View className="flex-row items-center gap-3 pb-2">
            {brand.look.logoUrl ? <Image contentFit="contain" source={{ uri: brand.look.logoUrl }} style={{ height: 40, width: 40 }} /> : null}
            <Text className="flex-1 text-base font-semibold text-foreground" numberOfLines={1}>
              {brand.look.name || "Your brand"}
            </Text>
            <Badge className="self-center" label={state.label} tone={state.tone} />
          </View>
          <FactRow label="Package" value={nativePackageNames(brand.parts).join(", ")} />
          <FactRow label="Included" value={NATIVE_INCLUDED_NAMES} />
          <FactRow label="Address" value={brand.host ?? "Not set yet"} />
          {hasNativePart(brand.parts, "android") ? (
            <FactRow label="App" value={brand.app.version ? `Release ${brand.app.version}, ${dates.date(brand.app.updatedAt)}` : "Not out yet"} />
          ) : null}
          {brand.end ? <FactRow label="Runs until" value={dates.date(brand.end)} /> : null}
          {brand.state === "GRACE" ? <FactRow label="Turns off after" value={dates.date(brand.graceUntil)} /> : null}
          {brand.state === "OFF" || brand.state === "ENDED" ? <FactRow label="Off since" value={dates.date(brand.offSince)} /> : null}
          <FactRow
            label="Agreement"
            value={brand.agreement ? `Signed ${dates.date(brand.agreement.signedAt)}` : "Not signed. Sign it on the website, in Settings."}
          />
          {built && more.length ? <FactRow label="You can add" value={`${more.join(", ")}. Ask on the website, in Settings.`} /> : null}
        </Card>

        <View>
          <SectionHeader title={built ? "Who your people contact" : "Brand"} />
          <Card className="gap-4">
            {built ? null : (
              <>
            <Picture label="Logo" onPick={(logoAssetId, logoUrl) => set({ logoAssetId, logoUrl })} url={look.logoUrl} />
            <Picture label="App icon" onPick={(iconAssetId, iconUrl) => set({ iconAssetId, iconUrl })} url={look.iconUrl} />
            <Input
              autoCapitalize="none"
              autoCorrect={false}
              error={wrongColor}
              label="Colour"
              maxLength={7}
              onChangeText={(color) => set({ color: color.trim().toLowerCase() })}
              placeholder="#7a1f2b"
              trailing={<View className="h-6 w-6 rounded-full" style={{ backgroundColor: known ? look.color : "transparent" }} />}
              value={look.color}
            />
              </>
            )}
            <Input autoCapitalize="none" keyboardType="email-address" label="Support email" onChangeText={(supportEmail) => set({ supportEmail })} value={look.supportEmail} />
            <Input keyboardType="phone-pad" label="Support phone" maxLength={20} onChangeText={(supportPhone) => set({ supportPhone })} value={look.supportPhone} />
            {built ? null : <Text variant="caption">{NATIVE_FINAL_LOOK}</Text>}
          </Card>
        </View>

        {brand.host ? <Address host={brand.host} /> : null}
        {brand.mail.domain ? <Mail mail={brand.mail} onChecked={(mail) => setBrand({ ...brand, mail })} /> : null}
      </View>
    </Screen>
  );
}

/** Their days to try it: a yes, or what is wrong. */
function Trial({ brand, onChanged }: { brand: OwnNativeBrand; onChanged: (brand: OwnNativeBrand) => void }) {
  const dates = useDates();
  const [telling, setTelling] = useState(false);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);

  async function say(done: string, change: () => Promise<OwnNativeBrand>) {
    setBusy(true);
    try {
      onChanged(await change());
      setTelling(false);
      setWords("");
      toastSuccess(done);
    } catch (error) {
      toastError("Could not send", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {brand.problem ? (
        <Text variant="caption">{`You told us on ${dates.date(brand.problem.at)}: ${brand.problem.text}`}</Text>
      ) : brand.testEnds ? (
        <Text className="font-semibold">{`Try it until ${dates.date(brand.testEnds)}`}</Text>
      ) : null}
      <View className="flex-row gap-2">
        <Button className="flex-1" disabled={busy} label="Approve" onPress={() => void say("Approved", approveOwnBrand)} size="sm" />
        <Button className="flex-1" disabled={busy} label="Something is wrong" onPress={() => setTelling(true)} size="sm" variant="outline" />
      </View>
      <Sheet fitContent onClose={() => setTelling(false)} open={telling}>
        <View className="gap-4 pb-2 pt-4">
          <Text className="text-lg font-semibold text-foreground">What is wrong?</Text>
          <Input label="Tell us in your own words" maxLength={1000} multiline onChangeText={setWords} value={words} />
          <Button disabled={words.trim().length < 3} label="Send" loading={busy} onPress={() => void say("Sent. We will fix it and tell you.", () => tellOwnProblem(words.trim()))} />
        </View>
      </Sheet>
    </>
  );
}

/** Before it is live: who tries it with them. */
function Testers({ brand, onChanged }: { brand: OwnNativeBrand; onChanged: (brand: OwnNativeBrand) => void }) {
  const [adding, setAdding] = useState(false);
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(done: string, change: () => Promise<OwnNativeBrand>) {
    setBusy(true);
    try {
      onChanged(await change());
      setAdding(false);
      setAccount("");
      toastSuccess(done);
    } catch (error) {
      toastError("Could not save", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <SectionHeader action={<Button label="Add" onPress={() => setAdding(true)} size="sm" variant="ghost" />} title="Testers" />
      <Card className="gap-1">
        <Text variant="caption">
          {brand.state !== "SETUP" ? "They get a button in the app that opens your new address. Nobody else sees it." : "Residents, guardians, cooks or wardens who try it with you. You are one already."}
        </Text>
        {brand.testers?.map((tester) => (
          <ListRow
            key={tester.id}
            right={<Button disabled={busy} label="Remove" onPress={() => void run("Removed", () => removeOwnTester(tester.id))} size="sm" variant="ghost" />}
            subtitle={tester.email ?? undefined}
            title={tester.name}
          />
        ))}
      </Card>
      <Sheet fitContent onClose={() => setAdding(false)} open={adding}>
        <View className="gap-4 pb-2 pt-4">
          <Text className="text-lg font-semibold text-foreground">Add testers</Text>
          <Input autoCapitalize="none" autoCorrect={false} label="Emails or phone numbers, with commas between" maxLength={4000} multiline onChangeText={setAccount} value={account} />
          <Button disabled={account.trim().length < 3} label="Add" loading={busy} onPress={() => void run("Added", () => addOwnTesters(account.trim()))} />
        </View>
      </Sheet>
    </View>
  );
}

function Picture({ label, onPick, url }: { label: string; onPick: (assetId: string, url: string) => void; url: string | null }) {
  const [busy, setBusy] = useState(false);

  async function pick() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      toastError("Photos are off", "Allow photo access to add a picture.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9 });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;

    setBusy(true);
    try {
      const { fileName, height, mimeType, uri, width } = asset;
      onPick(await uploadAsset(await prepareEvidenceForUpload({ fileName, height, mimeType, uri, width }), { accessLevel: "PUBLIC", label }), uri);
    } catch (error) {
      toastError("Could not upload", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="flex-row items-center gap-3">
      <View className="h-14 w-14 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40">
        {url ? <Image contentFit="contain" source={{ uri: url }} style={{ height: 52, width: 52 }} /> : null}
      </View>
      <Text className="flex-1 text-sm font-medium text-foreground">{label}</Text>
      <Button label={url ? "Change" : "Upload"} loading={busy} onPress={() => void pick()} size="sm" variant="outline" />
    </View>
  );
}

/** One DNS record to copy where the domain is managed. */
function Record({ record }: { record: DnsRecord }) {
  const parts: [string, string][] = [["Type", record.type], ["Name", record.name], ["Value", record.value]];

  return (
    <View className="gap-2">
      {parts.map(([label, value]) => (
        <View className="flex-row items-center gap-2" key={label}>
          <Text className="w-12" variant="caption">
            {label}
          </Text>
          <Text className="min-w-0 flex-1 text-[13px] text-foreground" numberOfLines={2} selectable>
            {value}
          </Text>
          <Button
            icon="copy"
            label="Copy"
            onPress={() => void Clipboard.setStringAsync(value).then(() => toastSuccess("Copied"))}
            size="sm"
            variant="ghost"
          />
        </View>
      ))}
      {record.priority ? <Text variant="caption">{`Priority ${record.priority}`}</Text> : null}
    </View>
  );
}

function Checked({ badge, children, note, onCheck, title }: { badge: ReactNode; children: ReactNode; note?: string | null; onCheck: () => Promise<void>; title: string }) {
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    try {
      await onCheck();
    } catch (error) {
      toastError("Could not check", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <SectionHeader title={title} />
      <Card className="gap-4">
        {badge}
        {children}
        {note ? <Text variant="caption">{note}</Text> : null}
        <Button label="Check" loading={busy} onPress={() => void check()} variant="outline" />
      </Card>
    </View>
  );
}

function Address({ host }: { host: string }) {
  const [address, setAddress] = useState<AddressCheck | null>(null);

  return (
    <Checked
      badge={address ? <Badge label={address.ready ? "Working" : "Not ready"} tone={address.ready ? "success" : "warning"} /> : null}
      note={address?.problem}
      onCheck={async () => setAddress(await checkOwnAddress())}
      title="Address"
    >
      {isOurNativeAddress(host) ? (
        <Text>{host}</Text>
      ) : (
        <Record record={address?.record ?? { name: host, type: "CNAME", value: PLATFORM_SITE_URL.replace("https://", "clients.") }} />
      )}
    </Checked>
  );
}

function Mail({ mail, onChecked }: { mail: OwnNativeBrand["mail"]; onChecked: (mail: OwnNativeBrand["mail"]) => void }) {
  const working = mail.status === "ACTIVE";

  return (
    <Checked
      badge={<Badge label={working ? "Working" : mail.status === "BROKEN" ? "Stopped working" : "Not ready"} tone={working ? "success" : mail.status === "BROKEN" ? "danger" : "warning"} />}
      onCheck={async () => onChecked(await checkOwnMail())}
      title="Mail"
    >
      {mail.records.map((record) => (
        <Record key={`${record.type} ${record.name}`} record={record} />
      ))}
    </Checked>
  );
}
