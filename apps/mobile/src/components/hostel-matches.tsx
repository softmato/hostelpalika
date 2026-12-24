import { topHostelMatches } from "@hostel/constants/hostel-match";
import { router } from "expo-router";
import { View } from "react-native";

import { Card, SectionHeader } from "@/components/ui/card";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { useAppSelector } from "@/hooks/redux";
import { loadNothing } from "@/hooks/use-platform-owner";
import { useResource } from "@/hooks/use-resource";
import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";
import { priceRange } from "@/lib/hostel-display";
import { publicQuery } from "@/lib/public-queries";

const getMyAnswers = async () =>
  unwrap(
    await api.get<ApiEnvelope<{ request: { budgetRange: string | null; preferredCollege: string | null } | null }>>("/users/expert-consultation-requests"),
  ).request;

/** The three hostels closest to what somebody told "Talk to an expert" (web Compare, "Matches for you"). Nothing until they have. */
export function HostelMatches() {
  const signedIn = useAppSelector((state) => state.auth.account !== null);
  const answers = useResource(signedIn ? getMyAnswers : loadNothing, { cacheKey: signedIn ? "public:my-expert-answers" : undefined });
  const query = publicQuery.hostels();
  const hostels = useResource(query.load, { cacheKey: query.key, topics: query.topics });
  const matches = topHostelMatches(hostels.data ?? [], answers.data ?? null);

  if (!matches.length) return null;

  return (
    <View>
      <SectionHeader title="Matches for you" />
      <Card>
        {matches.map(({ distanceKm, hostel, withinBudget }, index) => (
          <View key={hostel.id}>
            {index > 0 ? <RowDivider /> : null}
            <ListRow
              icon="hostel"
              onPress={() => router.push(`/hostel/${hostel.slug}`)}
              subtitle={[distanceKm === null ? null : `${distanceKm.toFixed(1)} km from your college`, withinBudget ? "In your budget" : null].filter(Boolean).join(" · ") || hostel.location.area}
              title={hostel.name}
              value={priceRange(hostel.pricing)}
            />
          </View>
        ))}
      </Card>
    </View>
  );
}
