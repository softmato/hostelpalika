import { bedsForRoomType, UNIT_TYPE_OPTIONS } from "@hostel/constants/room-types";
import { View } from "react-native";

import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { Toggle } from "@/components/ui/toggle";

export type Beds = { bedName: string; beds: string; unit: boolean };

/** What we fill in for a new type: the count its name suggests, one place for a studio or BHK. */
export const guessBeds = (roomType: string): Beds => ({
  bedName: "",
  beds: String(bedsForRoomType(roomType)),
  unit: UNIT_TYPE_OPTIONS.includes(roomType),
});

/** The stored fields of a type's beds. A whole unit is one place, whatever beds are inside. */
export const bedsToSave = ({ bedName, beds, unit }: Beds) => ({
  bedName: bedName.trim(),
  bedsPerRoom: unit ? 1 : Math.min(40, Math.max(1, Math.floor(Number(beds)) || 1)),
  unit,
});

/** The beds in one room of a type: how many, and what the owner calls them. */
export function BedFields({ onChange, unitChoice = false, value }: { onChange: (patch: Partial<Beds>) => void; unitChoice?: boolean; value: Beds }) {
  return (
    <View className="gap-3">
      {unitChoice ? (
        <ListRow
          right={<Toggle accessibilityLabel="Rent the whole room to one person" onChange={(unit) => onChange({ unit })} value={value.unit} />}
          subtitle="For a studio or flat. Counts as 1 place."
          title="Whole room to one person"
        />
      ) : null}
      <View className="flex-row gap-3">
        {value.unit ? null : (
          <View className="w-28">
            <Input keyboardType="number-pad" label="Beds in a room" maxLength={2} onChangeText={(beds) => onChange({ beds: beds.replace(/\D/g, "") })} value={value.beds} />
          </View>
        )}
        <View className="flex-1">
          <Input
            autoCapitalize="words"
            label={value.unit ? "Beds inside" : "Bed name"}
            maxLength={60}
            onChangeText={(bedName) => onChange({ bedName })}
            placeholder={value.unit ? "1 King Size Bed" : "King Size Bed"}
            value={value.bedName}
          />
        </View>
      </View>
    </View>
  );
}
