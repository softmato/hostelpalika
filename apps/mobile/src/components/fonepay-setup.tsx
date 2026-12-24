import * as Clipboard from "expo-clipboard";
import { File, Paths } from "expo-file-system";
import { router } from "expo-router";
import * as Sharing from "expo-sharing";
import { type ReactNode, useState } from "react";
import { Platform, View } from "react-native";

import {
  FONEPAY_DYNAMIC_QR_NEEDS,
  FONEPAY_LINK_WARNING,
  FONEPAY_MERCHANT_DOCUMENTS,
  FONEPAY_PROTECTIONS,
  FONEPAY_SECRET_MAX,
  FONEPAY_TYPES,
  fonepayBenefits,
  fonepayKeyFile,
  fonepayProgress,
  fonepayRemoveWarning,
  fonepayReplaceWarning,
  fonepayShareWarning,
  type FonepaySource,
  fonepaySourceLine,
  type FonepayType,
  fonepayType,
  keyPasteProblem,
  publicKeyPem,
  secretKeyProblem,
} from "@hostel/shared/utils/fonepay-setup";

import { useManagedHostel } from "@/components/kyc/use-managed-hostel";
import { HostelMark } from "@/components/overall-views";
import { SupportContact } from "@/components/support-contact";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Meter } from "@/components/ui/meter";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Sheet } from "@/components/ui/sheet";
import { Text } from "@/components/ui/text";
import { WalletMark } from "@/components/ui/wallet-mark";
import { useAppSelector } from "@/hooks/redux";
import { useAppTheme } from "@/hooks/use-app-theme";
import { usePinReady } from "@/hooks/use-pin-ready";
import { deleteGateway, type GatewayConfig, saveGateway, testGateway } from "@/lib/admin-manage-api";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * Fonepay for one hostel, in the order its bank works. The steps, the words and
 * the rules are the web page's (`fonepay-setup.tsx` there, and
 * `@hostel/shared/utils/fonepay-setup`): any change to the key or the login
 * switches online payment off, and only "Check and switch on" brings it back, so
 * a resident never meets a gateway nobody has tested.
 *
 * A change closes its sheet and asks for the app lock PIN in the confirm card.
 * What was typed stays in state until the save succeeds, so a wrong PIN does not
 * cost the owner the whole form. That matters most for Dynamic QR, whose secret key
 * comes behind a link that opens once: its form also saves the key on its own if
 * the login has not come yet, and never opens for somebody who has no PIN.
 */

type Patch = Omit<Parameters<typeof saveGateway>[0], "provider">;

export function FonepaySetup({
  config,
  onSaved,
  refresh,
}: {
  config: GatewayConfig;
  onSaved: (next: GatewayConfig[]) => void;
  refresh: () => unknown;
}) {
  const stored = fonepayType(config);
  /** What the owner is looking at; the stored key decides once it is taking payments. */
  const [choice, setChoice] = useState<FonepayType | null>(null);
  const type = (config.payable ? stored : (choice ?? stored)) ?? "CHECKOUT";
  const dynamic = type === "DYNAMIC_QR";
  const { key, live, login, ready } = fonepayProgress(config, type);
  /** Another product's login is stored, and the server drops it with its key. */
  const otherLogin = stored !== null && stored !== type && config.username?.configured === true;
  const hostel = useManagedHostel();
  const hasPin = usePinReady("Changing where payments go needs your app lock PIN.");
  const temporary = useAppSelector((state) => state.auth.account?.viaTemporaryCredential === true);
  /** Nothing stores this answer: having a key or a login is what proves it later. */
  const [answer, setAnswer] = useState<boolean | null>(null);
  const hasQr = answer ?? (stored || login ? true : null);
  const [sheet, setSheet] = useState<"bank" | "paste" | "secret" | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [terminal, setTerminal] = useState(config.merchantCode ?? "");
  const [secretKey, setSecretKey] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [secret, setSecret] = useState("");
  const from = config.sharing?.from ?? null;
  const usedBy = config.sharing?.usedBy ?? [];
  // A branch others follow cannot follow one itself; the server refuses it too.
  const sources = usedBy.length > 0 ? [] : (config.sharing?.sources ?? []);

  const put = async (patch: Patch) =>
    onSaved(await saveGateway({ accountKind: "MERCHANT", mode: "LIVE", provider: "FONEPAY", ...patch }));

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setProblem("");

    try {
      await work();
      toastSuccess(done);
    } catch (error) {
      setProblem(readApiError(error));
    } finally {
      setBusy(false);
    }
  };

  const switchOn = () =>
    run(async () => {
      // A row saved before test mode was dropped: the check reads the live login only.
      if (config.mode !== "LIVE") await put({ enabled: false });
      await testGateway("FONEPAY");
      await put({ enabled: true });
    }, "Online payment is on");

  const pinReady = () => {
    if (temporary) {
      toastError("Not allowed", "Temporary access cannot change where payments go.");
      return false;
    }
    return hasPin();
  };

  /** Only the PIN is asked for: the key and login are copied on the server, never shown. */
  const share = (source: FonepaySource) => {
    if (!pinReady()) return;

    const replacesOwn = !from && (stored !== null || Boolean(config.merchantCode));

    openConfirm({
      confirmLabel: "Use this",
      destructive: replacesOwn,
      message: fonepayShareWarning(source, replacesOwn),
      onConfirm: async (pin) => {
        try {
          await put({ pin: pin ?? "", useFrom: source.id });
          setProblem("");
          setTerminal("");
          toastSuccess(`This branch now uses ${source.name}'s Fonepay`);
        } catch (error) {
          toastError("Could not save", readApiError(error));
        }
      },
      pin: true,
      title: `Use ${source.name}'s Fonepay`,
    });
  };

  const saveWithPin = (patch: Patch, done: string, message: string, destructive = false) => {
    if (!pinReady()) return;

    setSheet(null);
    openConfirm({
      confirmLabel: destructive ? "Replace key" : "Save",
      destructive,
      message,
      onConfirm: async (pin) => {
        try {
          await put({ ...patch, enabled: false, pin: pin ?? "" });
          setProblem("");
          setUsername("");
          setPassword("");
          setSecret("");
          setSecretKey("");
          // The server dropped the old product's number with its key.
          if (stored === "DYNAMIC_QR" && !patch.merchantCode) setTerminal("");
          toastSuccess(done);
        } catch (error) {
          toastError("Could not save", readApiError(error));
        }
      },
      pin: true,
      title: "Enter your PIN",
    });
  };

  const replaceNote = fonepayReplaceWarning(stored, type);

  const makeKey = () =>
    saveWithPin(
      { generateKey: true },
      "Key made. Send the file to your bank.",
      replaceNote ??
        "We make two matching keys. The public key goes to your bank. The private key stays locked with us and signs each payment QR.",
      stored !== null,
    );

  const savePasted = () => {
    const wrong = keyPasteProblem(secret);

    if (wrong) toastError("Wrong key", wrong);
    else saveWithPin({ secret: secret.trim() }, "Key saved", replaceNote ?? "The key is encrypted and never shown again.", stored !== null);
  };

  /** The PIN is asked about before the owner opens the bank's link, not after. */
  const enterSecret = () => {
    if (pinReady()) setSheet("secret");
  };

  /** One product's number and login do not open the other, so neither is carried across. */
  const pick = (next: FonepayType) => {
    if (next === type) return;

    setChoice(next);
    setTerminal(stored === null || stored === next ? (config.merchantCode ?? "") : "");
    setUsername("");
    setPassword("");
  };

  const saveSecret = () => {
    const typed = secretKey.trim();
    const wrong = typed ? secretKeyProblem(typed) : null;

    if (wrong) {
      toastError("Wrong key", wrong);
      return;
    }

    const replaces = typed !== "" && stored !== null;

    saveWithPin(
      {
        merchantCode: terminal.trim(),
        // A blank field keeps what is stored, so it is left out.
        password: password || undefined,
        secretKey: typed || undefined,
        username: username.trim() || undefined,
      },
      "Bank details saved",
      replaces && replaceNote ? replaceNote : `Online payments will go to merchant ${terminal.trim()}.`,
      replaces,
    );
  };

  const remove = () =>
    openConfirm({
      confirmLabel: from ? "Stop sharing" : "Remove Fonepay",
      destructive: true,
      message: from
        ? `Online payment stops in this branch until it has its own Fonepay. ${from.name} is not affected.`
        : fonepayRemoveWarning(stored) +
          (usedBy.length > 0 ? ` Online payment also stops in ${usedBy.join(", ")}.` : ""),
      onConfirm: () =>
        run(async () => {
          await deleteGateway("FONEPAY");
          setAnswer(null);
          setChoice(null);
          setTerminal("");
          await refresh();
        }, from ? "This branch no longer shares Fonepay" : "Fonepay removed"),
      title: from ? `Stop using ${from.name}'s Fonepay?` : "Remove Fonepay?",
    });

  // Step 2 is done when the bank has answered, not when the key is made.
  const done = [hasQr === true, ready, dynamic ? ready : login, live];
  const count = done.filter(Boolean).length;

  const loginHint = login
    ? "Leave blank to keep the saved one."
    : dynamic && !otherLogin
      ? "Not sent yet? Leave it blank and add it later."
      : undefined;

  const branches =
    sources.length > 0 ? (
      <BranchFonepays
        current={from?.id}
        onPick={share}
        sources={sources}
        title={from || stored ? "Use another branch's Fonepay" : "Same bank account as another branch?"}
      />
    ) : null;

  if (from) {
    return (
      <View className="gap-5 pt-1">
        <Card className="gap-3">
          <View className="flex-row items-center gap-3">
            <WalletMark name="FONEPAY" size={44} />
            <Text className="flex-1" variant="subtitle">Online checkout</Text>
            <Badge label={live ? "Taking payments" : "Off"} tone={live ? "success" : "warning"} />
          </View>
          <View className="flex-row items-center gap-3">
            <HostelMark coverUrl={from.coverUrl} isBranch size={36} />
            <Text className="flex-1" variant="label">{`This branch uses ${from.name}'s Fonepay`}</Text>
          </View>
          <Text variant="muted">
            {live
              ? "Online rent goes to that bank account. To change the key or login, switch to that branch."
              : `Online payment is off in ${from.name}, so it is off here too.`}
          </Text>
          {config.merchantCode ? <Text variant="caption">{`${idName(stored)} ${config.merchantCode}`}</Text> : null}
          {problem ? <Text className="text-destructive" variant="caption">{problem}</Text> : null}
          <View className="flex-row gap-2">
            <Button
              className="flex-1"
              label="Check connection"
              loading={busy}
              onPress={() => void run(() => testGateway("FONEPAY"), "Fonepay accepted the login")}
              size="sm"
              variant="outline"
            />
            <Button className="flex-1" disabled={busy} label="Stop sharing" onPress={remove} size="sm" variant="outline" />
          </View>
        </Card>
        {branches}
      </View>
    );
  }

  return (
    <View className="gap-5 pt-1">
      <Card className="gap-3">
        <View className="flex-row items-center gap-3">
          <WalletMark name="FONEPAY" size={44} />
          <View className="flex-1">
            <Text variant="subtitle">Online checkout</Text>
            {stored ? <Text variant="caption">{FONEPAY_TYPES.find((one) => one.type === stored)?.name ?? ""}</Text> : null}
          </View>
          <Badge
            label={live ? "Taking payments" : ready ? "Ready to switch on" : key ? "Waiting for your bank" : "Not set up yet"}
            tone={live ? "success" : key ? "warning" : "neutral"}
          />
        </View>
        <Meter label={`${count} of ${done.length} steps done`} percent={(count / done.length) * 100} />
        {usedBy.length > 0 ? (
          <Text variant="caption">
            {`${usedBy.join(", ")} ${usedBy.length === 1 ? "uses" : "use"} this Fonepay too. Any change here changes it there.`}
          </Text>
        ) : null}
      </Card>
      {stored ? null : branches}
      {live ? null : <TypePicker onPick={pick} type={type} />}

      <Card>
        <Step current={hasQr !== true} done={done[0]} number={1} title="Business Fonepay QR from your bank">
          <Text variant="muted">Does this hostel already have one?</Text>
          <View className="flex-row gap-2">
            <Button
              className="flex-1"
              label="Yes"
              onPress={() => setAnswer(true)}
              size="sm"
              variant={hasQr === true ? "primary" : "outline"}
            />
            <Button
              className="flex-1"
              label="No"
              onPress={() => setAnswer(false)}
              size="sm"
              variant={hasQr === false ? "primary" : "outline"}
            />
          </View>
          {hasQr === false ? (
            <View className="gap-2 rounded-xl bg-muted p-3">
              <Text variant="muted">Ask the bank where the hostel has its account to register it as a Fonepay merchant. Take:</Text>
              {FONEPAY_MERCHANT_DOCUMENTS.map((name) => (
                <Text key={name} variant="label">{`•  ${name}`}</Text>
              ))}
              <Text variant="caption">A personal QR receives only about NPR 5,000 a day, so it cannot take rent online.</Text>
              <Button
                label="Use my normal QR for now"
                onPress={() => router.push("/manage/finance/payment-setup")}
                size="sm"
                variant="outline"
              />
            </View>
          ) : null}
        </Step>

        {dynamic ? (
          <Step current={hasQr === true && !ready} done={done[1]} number={2} title="Get these from your bank">
            <Text variant="muted">There is no key to send: the bank makes it.</Text>
            {FONEPAY_DYNAMIC_QR_NEEDS.map((need) => (
              <View key={need.title}>
                <Text variant="label">{`•  ${need.title}`}</Text>
                <Text variant="caption">{need.text}</Text>
              </View>
            ))}
          </Step>
        ) : (
        <Step current={hasQr === true && !ready} done={done[1]} number={2} title="Send these three to your bank">
          <Text variant="muted">Ask for “Checkout by Fonepay”. The bank needs all three together.</Text>
          <Text variant="label">{"•  Bank's application form, filled and signed"}</Text>
          <Text variant="label">{"•  Photo of your business QR"}</Text>
          <Text variant="label">{"•  Public key file"}</Text>
          {config.publicKey ? (
            <>
              <View className="flex-row gap-2">
                <Button
                  className="flex-1"
                  disabled={hostel.loading && !hostel.data}
                  icon="share-social"
                  label="Send key file"
                  onPress={() => void shareKeyFile(config.publicKey ?? "", hostel.data?.slug)}
                  size="sm"
                />
                <Button
                  label="Copy"
                  onPress={() => {
                    void Clipboard.setStringAsync(config.publicKey ?? "");
                    toastSuccess("Public key copied");
                  }}
                  size="sm"
                  variant="outline"
                />
              </View>
              <Text variant="caption">Safe to email. It cannot move money.</Text>
            </>
          ) : (
            <Button icon="key" label={key ? "Make a new key" : "Make my key"} onPress={makeKey} size="sm" />
          )}
          {config.publicKey ? (
            <Button label="Bank asked for a new key" onPress={makeKey} size="sm" variant="ghost" />
          ) : null}
          <Button
            label={key ? "Use a different key" : "My bank already has a key from me"}
            onPress={() => setSheet("paste")}
            size="sm"
            variant="ghost"
          />
        </Step>
        )}

        {dynamic ? (
          <Step current={hasQr === true && !ready} done={done[2]} number={3} title="Enter them here">
            <Text variant="muted">{FONEPAY_LINK_WARNING}</Text>
            {key ? (
              <View className="flex-row flex-wrap gap-2">
                <Badge label="Secret key saved" tone="success" />
                <Badge label={login ? "Login saved" : "Login missing"} tone={login ? "success" : "warning"} />
              </View>
            ) : null}
            {key && config.merchantCode ? <Text variant="label">{`${idName(type)} ${config.merchantCode}`}</Text> : null}
            <Button
              label={key ? "Change bank details" : "Enter bank details"}
              onPress={enterSecret}
              size="sm"
              variant={ready ? "outline" : "primary"}
            />
          </Step>
        ) : (
        <Step current={key && !login} done={done[2]} number={3} title="Enter what the bank sends back">
          <Text variant="muted">When the bank approves, it sends a terminal ID, a username and a password.</Text>
          {stored !== "DYNAMIC_QR" && config.merchantCode ? (
            <Text variant="label">{`${idName(type)} ${config.merchantCode}`}</Text>
          ) : null}
          <Button
            // The bank's login is for its own product: it would sit beside the other's key.
            disabled={stored === "DYNAMIC_QR"}
            label={login ? "Change bank details" : "Enter bank details"}
            onPress={() => setSheet("bank")}
            size="sm"
            variant={key && !login ? "primary" : "outline"}
          />
        </Step>
        )}

        <Step current={ready && !live} done={done[3]} last number={4} title="Check it and switch it on">
          <Text variant="muted">
            {dynamic
              ? "We ask Fonepay for a NPR 1 QR to test your details. Nobody pays it, so no money moves."
              : "We log in to Fonepay with your details to test them. No money moves."}
          </Text>
          {problem ? <Text className="text-destructive" variant="caption">{problem}</Text> : null}
          {live ? (
            <View className="flex-row gap-2">
              <Button
                className="flex-1"
                label="Check again"
                loading={busy}
                onPress={() => void run(() => testGateway("FONEPAY"), "Fonepay accepted the login")}
                size="sm"
                variant="outline"
              />
              <Button
                className="flex-1"
                disabled={busy}
                label="Switch off"
                onPress={() => void run(() => put({ enabled: false }), "Online payment is off")}
                size="sm"
                variant="outline"
              />
            </View>
          ) : (
            <Button disabled={!ready} label="Check and switch on" loading={busy} onPress={() => void switchOn()} size="sm" />
          )}
        </Step>
      </Card>

      {stored ? branches : null}

      <Facts facts={fonepayBenefits(type)} title="When it is on" />
      <Facts facts={FONEPAY_PROTECTIONS} title="How your bank details are stored" />

      <View>
        <SectionHeader
          subtitle="You apply in the hostel's name and we guide you. Never send anyone your password, not even us."
          title="Need help?"
        />
        <SupportContact />
      </View>

      {stored || config.merchantCode ? (
        <Button disabled={busy} icon="trash" label="Remove Fonepay" onPress={remove} variant="ghost" />
      ) : null}

      <Sheet
        footer={
          sheet === "bank" ? (
            <Button
              disabled={!terminal.trim() || (!login && (!username.trim() || !password))}
              label="Continue"
              onPress={() =>
                saveWithPin(
                  {
                    merchantCode: terminal.trim(),
                    // A blank field keeps what is stored, so it is left out.
                    password: password || undefined,
                    username: username.trim() || undefined,
                  },
                  "Bank details saved",
                  `Online payments will go to terminal ${terminal.trim()}.`,
                )
              }
            />
          ) : sheet === "secret" ? (
            <Button
              disabled={!terminal.trim() || (!key && !secretKey.trim()) || (otherLogin && (!username.trim() || !password))}
              label="Continue"
              onPress={saveSecret}
            />
          ) : (
            <Button disabled={!secret.trim()} label="Continue" onPress={savePasted} />
          )
        }
        onClose={() => setSheet(null)}
        open={sheet !== null}
        title={sheet === "paste" ? "Use the key you already have" : sheet === "secret" ? "Dynamic QR details" : "Bank details"}
      >
        <View className="gap-3 pb-2">
          <View className="flex-row items-center gap-3">
            <WalletMark name="FONEPAY" size={36} />
            <Text className="flex-1" variant="caption">
              {sheet === "paste"
                ? "Only if your bank already has a public key from you. Paste the private key that matches it."
                : sheet === "secret"
                  ? FONEPAY_LINK_WARNING
                  : "Copy these exactly from the bank's email or letter. Encrypted before saving."}
            </Text>
          </View>
          {sheet === "paste" ? (
            <Input
              autoCapitalize="none"
              autoCorrect={false}
              hint="With or without the BEGIN and END lines. Both work."
              label="Private key"
              multiline
              onChangeText={setSecret}
              value={secret}
            />
          ) : (
            <>
              {sheet === "secret" ? (
                <>
                  <Input
                    autoCapitalize="none"
                    autoCorrect={false}
                    hint="Usually the merchant ID. If Fonepay refuses it, try the terminal ID."
                    label="Merchant code"
                    maxLength={64}
                    onChangeText={setTerminal}
                    value={terminal}
                  />
                  <Input
                    autoCapitalize="none"
                    autoCorrect={false}
                    hint={key ? "Leave blank to keep the saved one." : "The key itself, not the link."}
                    label="Secret key"
                    maxLength={FONEPAY_SECRET_MAX}
                    onChangeText={setSecretKey}
                    placeholder={key ? "Saved" : ""}
                    value={secretKey}
                  />
                </>
              ) : (
                <Input autoCapitalize="none" autoCorrect={false} label="Terminal ID" onChangeText={setTerminal} value={terminal} />
              )}
              <Input
                autoCapitalize="none"
                autoCorrect={false}
                hint={loginHint}
                label="Username"
                onChangeText={setUsername}
                placeholder={login ? "Saved" : ""}
                value={username}
              />
              <Input
                hint={loginHint}
                label="Password"
                onChangeText={setPassword}
                placeholder={login ? "Saved" : ""}
                secure
                value={password}
              />
            </>
          )}
        </View>
      </Sheet>
    </View>
  );
}

/** What the bank calls the number: a terminal ID for Checkout, a merchant code for Dynamic QR. */
const idName = (type: FonepayType | null) => (type === "DYNAMIC_QR" ? "Merchant code" : "Terminal");

/** Which of Fonepay's two products the bank gave; the ⓘ says how they differ. Choosing here saves nothing. */
function TypePicker({ onPick, type }: { onPick: (type: FonepayType) => void; type: FonepayType }) {
  const { colors } = useAppTheme();
  const [info, setInfo] = useState<(typeof FONEPAY_TYPES)[number] | null>(null);

  return (
    <View>
      <SectionHeader title="Which Fonepay did your bank give you?" />
      <View className="gap-2.5">
        {FONEPAY_TYPES.map((one) => (
          <PressableScale
            accessibilityRole="radio"
            accessibilityState={{ checked: type === one.type }}
            className={`min-h-14 flex-row items-center gap-2 rounded-2xl border bg-card py-1.5 pl-4 pr-2 ${type === one.type ? "border-primary" : "border-border"}`}
            key={one.type}
            onPress={() => onPick(one.type)}
          >
            <Glyph
              color={type === one.type ? colors.primary : colors.mutedForeground}
              name={type === one.type ? "checkmark-circle" : "ellipse"}
              size={20}
            />
            <Text className="flex-1" variant="label">{one.name}</Text>
            {one.recommended ? <Badge label="Recommended" tone="success" /> : null}
            <IconButton label={`About ${one.name}`} name="information-circle" onPress={() => setInfo(one)} />
          </PressableScale>
        ))}
      </View>
      <Sheet onClose={() => setInfo(null)} open={info !== null} title={info?.name}>
        <View className="gap-2 pb-2">
          <Text variant="label">{info?.sign}</Text>
          <Text variant="muted">{info?.why}</Text>
        </View>
      </Sheet>
    </View>
  );
}

/** The owner's other branches with Fonepay on, each one tap from being used here. */
function BranchFonepays({
  current,
  onPick,
  sources,
  title,
}: {
  current: string | undefined;
  onPick: (source: FonepaySource) => void;
  sources: FonepaySource[];
  title: string;
}) {
  return (
    <View>
      <SectionHeader title={title} />
      <Card padding="px-4 py-1">
        {sources.map((source, index) => (
          <View key={source.id}>
            {index > 0 ? <RowDivider inset /> : null}
            <ListRow
              left={<HostelMark coverUrl={source.coverUrl} isBranch />}
              onPress={source.id === current ? undefined : () => onPick(source)}
              right={source.id === current ? <Badge label="In use" tone="success" /> : undefined}
              subtitle={fonepaySourceLine(source)}
              title={source.name}
            />
          </View>
        ))}
      </Card>
    </View>
  );
}

/** The bank's form asks for a `.pem` file, so a file is what goes out. */
async function shareKeyFile(publicKey: string, slug: string | undefined) {
  const name = fonepayKeyFile(slug);
  const text = publicKeyPem(publicKey);

  try {
    if (Platform.OS === "web") {
      const url = URL.createObjectURL(new Blob([text], { type: "application/x-pem-file" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return;
    }

    const file = new File(Paths.cache, name);
    if (file.exists) file.delete();
    file.create();
    file.write(text);
    await Sharing.shareAsync(file.uri, { dialogTitle: "Send to your bank", mimeType: "application/x-pem-file" });
  } catch (error) {
    toastError("Could not share the file", readApiError(error));
  }
}

function Facts({ facts, title }: { facts: typeof FONEPAY_PROTECTIONS; title: string }) {
  return (
    <View>
      <SectionHeader title={title} />
      <Card padding="px-4 py-1">
        {facts.map((fact, index) => (
          <View key={fact.title}>
            {index > 0 ? <RowDivider inset /> : null}
            <ListRow icon={fact.glyph} subtitle={fact.text} title={fact.title} />
          </View>
        ))}
      </Card>
    </View>
  );
}

function Step({
  children,
  current,
  done,
  last = false,
  number,
  title,
}: {
  children: ReactNode;
  current: boolean;
  done: boolean;
  last?: boolean;
  number: number;
  title: string;
}) {
  const { colors } = useAppTheme();
  const filled = done || current;

  return (
    <View className="flex-row gap-3">
      <View className="items-center">
        <View
          accessibilityLabel={`Step ${number}, ${done ? "done" : current ? "do this now" : "later"}`}
          className={`h-7 w-7 items-center justify-center rounded-full ${filled ? "bg-primary" : "bg-muted"}`}
        >
          {done ? (
            <Glyph color={colors.primaryForeground} name="checkmark" size={15} />
          ) : (
            <Text className={filled ? "text-primary-foreground" : "text-muted-foreground"} variant="label">
              {String(number)}
            </Text>
          )}
        </View>
        {last ? null : <View className={`w-px flex-1 ${done ? "bg-primary" : "bg-border"}`} />}
      </View>
      <View className={`flex-1 gap-2.5 ${last ? "" : "pb-6"}`}>
        <Text className="pt-0.5" variant="label">{title}</Text>
        {children}
      </View>
    </View>
  );
}
