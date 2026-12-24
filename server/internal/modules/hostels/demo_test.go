package hostels

import (
	"bytes"
	"os"
	"testing"
)

// TestDemoHostelsCopy fails when the embedded copy drifts from the TS file.
func TestDemoHostelsCopy(t *testing.T) {
	ts, err := os.ReadFile("../../../../apps/web/src/modules/hostels/demo-hostels.json")
	if err != nil {
		t.Skip("TS tree not present")
	}
	// Git writes the TS file with Windows line endings on a Windows checkout.
	if !bytes.Equal(bytes.ReplaceAll(ts, []byte("\r\n"), []byte("\n")), demoJSON) {
		t.Fatal("demo-hostels.json differs from apps/web/src/modules/hostels/demo-hostels.json: copy it again")
	}
}
