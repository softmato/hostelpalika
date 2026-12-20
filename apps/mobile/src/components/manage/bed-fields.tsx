import { bedsForRoomType, ROOM_ITEMS_LIMIT, UNIT_TYPE_OPTIONS } from "@hostel/constants/room-types";
import { View } from "react-native";

import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/layout";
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

/** "AC, 2 tables" as the list it is saved as; the same thing twice counts once. */
export function itemsToSave(text: string) {
  const items = text.split(",").map((item) => item.trim().slice(0, 60)).filter(Boolean);
  return items.filter((item, at) => items.findIndex((other) => other.toLowerCase() === item.toLowerCase()) === at).slice(0, ROOM_ITEMS_LIMIT);
}

/** What is inside one room or space: typed with commas, or tapped from our ideas. */
export function ItemsField({ ideas, onChange, value }: { ideas: string[]; onChange: (text: string) => void; value: string }) {
  const items = itemsToSave(value);
  const left = ideas.filter((idea) => !items.some((item) => item.toLowerCase() === idea.toLowerCase()));

  return (
    <View className="gap-2">
      <Input hint="Put a comma between things." label="What's inside" onChangeText={onChange} placeholder="AC, 2 study tables" value={value} />
      <View className="flex-row flex-wrap gap-2">
        {left.map((idea) => (
          <Chip icon="add" key={idea} label={idea} onPress={() => onChange([...items, idea].join(", "))} />
        ))}
      </View>
    </View>
  );
}
