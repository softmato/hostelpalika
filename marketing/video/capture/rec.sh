# source rec.sh — drive the phone and screen-record one clip, logging every touch.
# Touch log lines: "<seconds since record start> tap x y" / "swipe x1 y1 x2 y2 ms"
# so the composition can draw finger ripples exactly where and when they happened.
export MSYS_NO_PATHCONV=1
HERE="$(cygpath -m "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)")"
OUT="$HERE/../assets/raw/clips"; mkdir -p "$OUT"

now() { date +%s.%N; }
t() { awk -v a="$(now)" -v b="$T0" 'BEGIN{printf "%.2f", a-b}'; }

# Take state lives in a file, so one take can span several shell calls (rec_* below reload it).
STATE="$OUT/.rec"
# screenrecord stops at 180 s, so each take records 175 s parts in a loop on the phone
# (`_rec_on serial name`) and `_rec_off` joins them. ponytail: ~0.3 s gap per part boundary,
# so touch times drift that much after each 175 s; fine for finger ripples.
_rec_on() {
  adb -s "$1" shell "rm -f /sdcard/hp_$2_*.mp4 /sdcard/hp_stop"
  adb -s "$1" shell "i=1; while [ ! -f /sdcard/hp_stop ] && [ \$i -le 20 ]; do screenrecord --bit-rate 20000000 --time-limit ${RECPART:-175} /sdcard/hp_$2_\$i.mp4; i=\$((i+1)); done" &
}
_rec_off() { # serial name -> $OUT/name.mp4
  local f parts got=() ins=() fl="" i=0
  parts=$(adb -s "$1" shell "ls /sdcard/hp_$2_*.mp4" 2>/dev/null | tr -d '\r' | sort -t_ -k3 -n)
  for f in $parts; do
    { adb -s "$1" pull "$f" "$OUT/.${f##*/}" >/dev/null 2>&1 || { sleep 1; adb -s "$1" pull "$f" "$OUT/.${f##*/}" >/dev/null; }; } || continue
    # a part cut off before its first frame has no duration: drop it, it holds nothing
    ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/.${f##*/}" | grep -q '^[0-9]' && got+=("$OUT/.${f##*/}")
  done
  # screenrecord files are variable frame rate, so a stream-copy concat breaks the timing:
  # join with the concat filter (re-encode) instead. One part is just moved.
  if [ ${#got[@]} -gt 1 ]; then
    local d pre=""
    for f in "${got[@]}"; do # pad a still tail out to the part's real length, so later touches stay in sync
      d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f"); ins+=(-i "$f")
      pre+="[$i:v]fps=30,tpad=stop_mode=clone:stop_duration=180,trim=duration=$d,setpts=PTS-STARTPTS[p$i];"; fl+="[p$i]"; i=$((i + 1))
    done
    ffmpeg -v error -y "${ins[@]}" -filter_complex "$pre${fl}concat=n=$i:v=1:a=0[v]" -map "[v]" -c:v libx264 -crf 16 -preset veryfast "$OUT/$2.mp4"
  else mv "${got[0]}" "$OUT/$2.mp4"; fi
  rm -f "$OUT"/.hp_$2_*.mp4
  # a part dropped above stays on the phone, so it can still be pulled and repaired by hand
  if [ ${#got[@]} -eq "$(echo "$parts" | wc -w)" ]; then adb -s "$1" shell "rm -f /sdcard/hp_$2_*.mp4 /sdcard/hp_stop"
  else echo "WARNING: $2 dropped an unreadable part; kept on the phone as /sdcard/hp_$2_*.mp4"; adb -s "$1" shell "rm -f /sdcard/hp_stop"; fi
  echo "saved $2 ($(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/$2.mp4")s, ${#got[@]} part(s), $(wc -l < "$OUT/$2.touches") touches)"
}
_rec_kill() { # stop file first, so the loop exits once screenrecord finalises its part
  adb -s "$1" shell "touch /sdcard/hp_stop; pkill -INT screenrecord" 2>/dev/null
  # a long part can take seconds to finalise (moov atom); pulling it early gives an unreadable file
  adb -s "$1" shell "i=0; while [ \$i -lt 60 ]; do pgrep screenrecord >/dev/null || break; sleep 0.5; i=\$((i+1)); done"; }
rec_start() { # name [seconds, ignored] — one phone ($ANDROID_SERIAL)
  CLIP=$1; LOG="$OUT/$CLIP.touches"; : > "$LOG"
  _rec_on "$ANDROID_SERIAL" "$CLIP"
  T0=$(now); echo "CLIP=$CLIP; T0=$T0; LOG='$LOG'; MODE=1; RSER=$ANDROID_SERIAL" > "$STATE"; sleep 1.2
}
rec_stop() {
  _rec_kill "${RSER:-$ANDROID_SERIAL}"; sleep 2.5; _rec_off "${RSER:-$ANDROID_SERIAL}" "$CLIP"
  rm -f "$STATE"; LOG=/dev/null
}
# Two phones (demo-video.md): `rec2_start <slug>` records both, clips <slug>-A / <slug>-B,
# each with its own touch log. `on A` / `on B` points every helper (and ui.mjs) at that phone.
SER_A=${SER_A:-RZCY81L8MCZ}; SER_B=${SER_B:-061162513H005522}
on() { PH=$1; eval "export ANDROID_SERIAL=\$SER_$1; [ -n \"\${LOG_$1:-}\" ] && LOG=\$LOG_$1 && T0=\$T0_$1"; return 0; }
rec2_start() { # slug
  CLIP=$1; local p s c
  for p in A B; do
    eval "s=\$SER_$p"; c="$1-$p"; : > "$OUT/$c.touches"; eval "LOG_$p='$OUT/$c.touches'"
    _rec_on "$s" "$c"; eval "T0_$p=\$(now)"
  done
  echo "CLIP=$CLIP; T0_A=$T0_A; T0_B=$T0_B; LOG_A='$LOG_A'; LOG_B='$LOG_B'; MODE=2" > "$STATE"
  sleep 1.2; on "${PH:-A}"
}
rec2_stop() {
  _rec_kill "$SER_A"; _rec_kill "$SER_B"; sleep 2.5
  _rec_off "$SER_A" "$CLIP-A"; _rec_off "$SER_B" "$CLIP-B"
  rm -f "$STATE"; unset LOG_A LOG_B T0_A T0_B; on "${PH:-A}"
}
tap()   { echo "$(t) tap $1 $2" >> "$LOG"; adb shell input tap "$1" "$2"; }
swipe() { echo "$(t) swipe $1 $2 $3 $4 $5" >> "$LOG"; adb shell input swipe "$1" "$2" "$3" "$4" "$5"; }
key()   { adb shell input keyevent "$1"; }
type_slow() { # text typed a character at a time, like a person
  local s=$1 i
  for ((i = 0; i < ${#s}; i++)); do local c="${s:i:1}"; [ "$c" = " " ] && c="%s"; adb shell input text "$c"; sleep 0.05; done
}
# typef: a field in one adb call, one `input text` per character — fast, and the Samsung
# keyboard drops letters when a whole string arrives at once. clearf: select all + delete.
typef() { local s=$1 i c cmd=""; for ((i = 0; i < ${#s}; i++)); do c="${s:i:1}"; [ "$c" = " " ] && c="%s"; [ "$c" = "'" ] && c="\'"; cmd+="input text '$c';"; done; adb shell "$cmd"; }
clearf() { adb shell input keycombination KEYCODE_CTRL_LEFT KEYCODE_A; adb shell input keyevent KEYCODE_DEL; }
at() { node "$HERE/ui.mjs" find "$@"; } # -> "x y"
tapt() { local p; p=$(at "$@") || return 1; tap $p; }
shot() { adb exec-out screencap -p > "${SCR:-$HERE/../assets/raw}/$1.png"; }
SCR="${SCR:-$HERE/../assets/raw}"
sheet() { # clip [frames] -> contact sheet in scratchpad/sheet.png
  local n=${2:-10} d; d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/$1.mp4")
  ffmpeg -v error -y -i "$OUT/$1.mp4" -vf "fps=$n/$d,scale=180:-1,tile=${n}x1" -frames:v 1 "$SCR/sheet.png"
}
dtap() { echo "$(t) tap $1 $2" >> "$LOG"; adb shell "input tap $1 $2 & sleep 0.12; input tap $1 $2"; echo "$(t) tap $1 $2" >> "$LOG"; }
zoomto() { # zoom one level towards a named marker (taps just below it so the marker isn't selected)
  local p; p=$(at "$1") || return 1; set -- $p; dtap $1 $(( $2 + ${ZOFF:-45} ));
}
KTM="Alsus|Leeway|Education Light|Sarthak|Aadarsh|Jyatha|Kupondole|Lazimpat|Panipokhari|Pathshala|Chaksibari|Saathi|Aangan|Thapagaun|Himal Chhaya|Dream home|Prasanga|Tusal|Boudha"
zoomktm() { local p; p=$(node "$HERE/ui.mjs" centroid "$KTM") || return 1; set -- $p; dtap $1 $(( $2 + ${ZOFF:-30} )); }
# one zoom step: drag the Kathmandu cluster to centre, then double-tap a free spot beside it
zstep() {
  local c; c=$(node "$HERE/ui.mjs" centroid "$KTM") || return 1; set -- $c
  swipe $1 $2 360 ${CY:-760} 450; sleep 0.9
  local e; e=$(node "$HERE/ui.mjs" empty "360,${CY:-760}"); dtap $e
}
# zoom until the Kathmandu hostels spread over $1 px vertically (max 10 steps)
zoomin() { local i s; for i in 1 2 3 4 5 6 7 8 9 10; do s=$(node "$HERE/ui.mjs" spread "$KTM"); [ "$s" -ge "$1" ] && return; zstep; sleep 1.2; done; }
LOG=/dev/null; T0=$(now); [ -f "$STATE" ] && . "$STATE"; [ "${MODE:-}" = 2 ] && on "${PH:-A}"; : # resume a take
# hk: hide the keyboard only when it is up (a bare Back would leave the screen).
hk() { sleep 0.4; adb shell dumpsys input_method | grep -q "mInputShown=true" && key 4; sleep 0.8; }
