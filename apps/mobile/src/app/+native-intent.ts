import { isHere } from "@/lib/client-brand";

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const url = new URL(path, "hostelpalika:///");
    if (url.hostname === "expo-sharing") return "/share-payment";

    // A link to one of our own pages, in a client's app: its Home.
    return isHere(url.pathname) ? path : "/";
  } catch { return path; }
}
