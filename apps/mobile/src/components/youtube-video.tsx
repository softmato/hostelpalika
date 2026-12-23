import { View } from "react-native";
import { WebView } from "react-native-webview";

import { SITE_URL } from "@/lib/site-url";

/**
 * A YouTube video (a guide chapter's, or the KYC film's), played in place. Loaded as a page of ours (baseUrl
 * = the site) rather than the embed URL itself: YouTube refuses an embed that
 * arrives with no referrer, which is what a bare WebView request sends.
 */
export function YoutubeVideo({ video }: { video: { id: string; start?: number } }) {
  const src = `https://www.youtube-nocookie.com/embed/${video.id}?rel=0&playsinline=1${video.start ? `&start=${video.start}` : ""}`;
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%}</style></head><body><iframe src="${src}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe></body></html>`;
  return (
    <View className="overflow-hidden rounded-2xl border border-border bg-black" style={{ aspectRatio: 16 / 9, width: "100%" }}>
      <WebView
        allowsFullscreenVideo
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        source={{ baseUrl: SITE_URL, html }}
        style={{ backgroundColor: "#000" }}
      />
    </View>
  );
}
