import { FormQrPage } from "@/components/manage/form-qr-page";
import { AppBar } from "@/components/ui/app-bar";
import { Screen } from "@/components/ui/screen";

/** The hostel's one QR on its own: new people and those already living here fill the same form. */
export default function FormQrScreen() {
  return (
    <Screen header={<AppBar centerTitle showBack title="Your QR" />}>
      <FormQrPage />
    </Screen>
  );
}
