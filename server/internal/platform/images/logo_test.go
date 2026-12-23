package images

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"

	"github.com/softmato/hostelpalika/server/internal/platform/pdf"
)

// A small logo used to reach the PDF writer in the file type it was uploaded in,
// so a WebP or 16-bit PNG logo printed as the hostel's initials.
func TestLogoPNGDrawsOnPaper(t *testing.T) {
	deep := image.NewNRGBA64(image.Rect(0, 0, 200, 120))
	for x := range 200 {
		for y := range 120 {
			deep.Set(x, y, color.NRGBA64{R: 0xc026, G: uint16(x * 300), B: 0x5a5a, A: 0xffff})
		}
	}
	var src bytes.Buffer
	if err := png.Encode(&src, deep); err != nil {
		t.Fatal(err)
	}
	variants, err := Variants(src.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	webp := variants[len(variants)-1].WebP
	if pdf.New().Image(webp, 40, 700, 42, 42) {
		t.Fatal("the PDF writer draws WebP now: LogoPNG may go")
	}
	for name, raw := range map[string][]byte{"webp": webp, "16-bit png": src.Bytes()} {
		logo, err := LogoPNG(raw, 360)
		if err != nil {
			t.Fatal(name, err)
		}
		if !pdf.New().Image(logo, 40, 700, 42, 42) {
			t.Errorf("%s logo is not drawn", name)
		}
	}
	if _, err := LogoPNG([]byte("not an image"), 360); err == nil {
		t.Error("junk passed as a logo")
	}
}
