package nativebrand

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
)

// A client's exact colour (B6). The TS copy is in packages/shared/src/brand/themes.ts; both
// pass testdata/vectors/brand-colors.json.

var hexColor = regexp.MustCompile(`^#[0-9a-f]{6}$`)

// MinContrast is WCAG AA for normal text: the accent carries white words.
const MinContrast = 4.5

// IsColor: a lower-case #rrggbb.
func IsColor(s string) bool { return hexColor.MatchString(s) }

type rgb [3]float64

func parse(hex string) rgb {
	n, _ := strconv.ParseUint(hex[1:], 16, 32)
	return rgb{float64(n >> 16), float64(n >> 8 & 255), float64(n & 255)}
}

// mix moves a colour towards another by share (0 to 1).
func mix(from, to rgb, share float64) string {
	v := [3]int{}
	for i := range v {
		v[i] = int(math.Floor(from[i] + float64((to[i]-from[i])*share) + 0.5)) // float64: never fused, as in JS
	}
	return fmt.Sprintf("#%02x%02x%02x", v[0], v[1], v[2])
}

func luminance(c rgb) float64 {
	sum := 0.0
	for i, weight := range [3]float64{0.2126, 0.7152, 0.0722} {
		v := c[i] / 255
		if v <= 0.04045 {
			v /= 12.92
		} else {
			v = math.Pow((v+0.055)/1.055, 2.4)
		}
		sum += v * weight
	}
	return sum
}

// Readable: whether white words can be read on this colour. When not, nearest is the same
// colour made just dark enough.
func Readable(hex string) (ok bool, nearest string) {
	nearest = hex
	for step := 0; 1.05/(luminance(parse(nearest))+0.05) < MinContrast; {
		step++
		nearest = mix(parse(hex), rgb{}, float64(step)/50)
	}
	return nearest == hex, nearest
}

// Shades are the light-side colours a paper is drawn in: hostelTheme(hex).light.
func Shades(hex string) (accent, deep, soft string) {
	c := parse(hex)
	return hex, mix(c, rgb{}, 0.23), mix(c, rgb{255, 255, 255}, 0.9)
}
