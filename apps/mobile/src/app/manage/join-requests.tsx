import { Redirect } from "expo-router";

/** Join requests moved into Just submitted (owner, 2026-12-16); old push links land there. */
export default function JoinRequestsScreen() {
  return <Redirect href="/manage/applications" />;
}
