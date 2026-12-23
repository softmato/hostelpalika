import { PlatformNativeBrandPageContent } from "@/app/_components/platform-native-branding-page";

export default async function PlatformNativeBrandPage({ params }: { params: Promise<{ hostelId: string }> }) {
  return <PlatformNativeBrandPageContent hostelId={(await params).hostelId} />;
}
