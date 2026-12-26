package hostels

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/plans"
)

// The portal shows this text beside a Nepali one (packages/shared/src/constants/native-agreement-ne.ts),
// whose test reads the same file. After changing the English: UPDATE_GOLDEN=1 go test -run NativeTerms
// here, then the Nepali.
func TestNativeTermsMatchTheKeptText(t *testing.T) {
	const kept = "../../../../packages/shared/src/constants/native-agreement.en.json"
	// Every part, none, and the Android app alone: between them, every line there is.
	got := map[string][]agreementSection{}
	for name, parts := range map[string][]string{"androidOnly": {plans.NativeAndroid}, "everything": nil, "portalOnly": {}} {
		got[name] = nativeTerms(&nativeDeal{Parts: parts, Price: plans.NativePrice{Annual: 100000, HalfYearly: 55000, Monthly: 10000, Setup: 35000}}, "Softmato Technology Private Limited")
	}
	// The setup paid another way than in two halves: nothing first, all of it first, or a part.
	for name, first := range map[string]int64{"setupFirstNothing": 0, "setupFirstAll": 35000, "setupFirstPart": 10000} {
		got[name] = nativeTerms(&nativeDeal{Price: plans.NativePrice{Annual: 100000, HalfYearly: 55000, Monthly: 10000, Setup: 35000}, SetupFirst: &first}, "Softmato Technology Private Limited")
	}
	got["liveChange"] = nativeTerms(&nativeDeal{Price: plans.NativePrice{Annual: 100000, HalfYearly: 55000, Monthly: 10000, Setup: 35000}, Stage: nativebrand.Live}, "Softmato Technology Private Limited")
	if os.Getenv("UPDATE_GOLDEN") != "" {
		b, err := json.MarshalIndent(got, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(kept, append(b, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	b, err := os.ReadFile(kept)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string][]agreementSection{}
	if err := json.Unmarshal(b, &want); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatal("the agreement's English changed: update the kept text and its Nepali")
	}
}
