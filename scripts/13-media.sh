#!/bin/bash
# Background video clips for the VIPERS look, stored on the server in /opt/vipers/edge/media and served by Caddy at
# /vipers-media/ (range requests, long cache). Source: Pexels (https://www.pexels.com/license/ - free for commercial
# use, no attribution required; people shown must not be implied to endorse the product). 960x540, muted loops.
# Idempotent: a clip already present and valid is kept.
source "$(dirname "$0")/00-guard.sh" 2>/dev/null || source /tmp/00-guard.sh
set -euo pipefail
D=/opt/vipers/edge/media
install -d -m 755 "$D"
get() {   # get NAME URL
  local f="$D/$1"
  if [ -s "$f" ] && head -c 12 "$f" | grep -q ftyp; then echo "kept $1"; return; fi
  curl -fsSL -m 180 -A 'Mozilla/5.0' -o "$f.tmp" "$2"
  head -c 12 "$f.tmp" | grep -q ftyp || { rm -f "$f.tmp"; echo "ABORT: $1 is not an MP4 video"; exit 1; }
  chmod 644 "$f.tmp"; mv -f "$f.tmp" "$f"
  echo "downloaded $1 ($(du -h "$f" | cut -f1))"
}
get doctor-stethoscope.mp4 https://videos.pexels.com/video-files/5234538/5234538-sd_960_540_25fps.mp4   # Polina Tankilevitch
get doctors-results.mp4    https://videos.pexels.com/video-files/5453576/5453576-sd_960_540_25fps.mp4   # Tima Miroshnichenko
get lab-microscope.mp4     https://videos.pexels.com/video-files/9244192/9244192-sd_960_540_25fps.mp4   # Mikhail Nilov
get doctor-notes.mp4       https://videos.pexels.com/video-files/5453379/5453379-sd_960_540_25fps.mp4   # Tima Miroshnichenko
# Section photos (Pexels License), 1600 px compressed JPEG: each working area of the system crossfades its own three
install -d -m 755 "$D/photos"
photo() {  # photo NAME PEXELS-ID
  local f="$D/photos/$1.jpg"
  if [ -s "$f" ] && [ "$(head -c 3 "$f" | od -An -tx1 | tr -d ' ')" = ffd8ff ]; then echo "kept photos/$1.jpg"; return; fi
  curl -fsSL -m 120 -A 'Mozilla/5.0' -o "$f.tmp" "https://images.pexels.com/photos/$2/pexels-photo-$2.jpeg?auto=compress&cs=tinysrgb&w=1600"
  [ "$(head -c 3 "$f.tmp" | od -An -tx1 | tr -d ' ')" = ffd8ff ] || { rm -f "$f.tmp"; echo "ABORT: $1 is not a JPEG"; exit 1; }
  chmod 644 "$f.tmp"; mv -f "$f.tmp" "$f"; echo "downloaded photos/$1.jpg ($(du -h "$f" | cut -f1))"
}
photo reception-1 30677591; photo reception-2 30688589; photo reception-3 5721671    # blood-pressure checks, Lagos clinics; nurse
photo clinical-1  7579823;  photo clinical-2  7579831;  photo clinical-3  5215012    # consultations, examination
photo ward-1      6129676;  photo ward-2      236380;   photo ward-3      5049242    # nurse at the bedside, wards
photo lab-1       9243728;  photo lab-2       9243537;  photo lab-3       8851458    # microscope, results, test tubes
photo office-1    4989132;  photo office-2    19131212; photo office-3    19957221   # notes, records, notes with a tablet
# Typography (SIL Open Font License 1.1, self-hosted so it works offline): Inter (text) + Plus Jakarta Sans (headings)
install -d -m 755 "$D/fonts"
font() {  # font NAME URL
  local f="$D/fonts/$1"
  if [ -s "$f" ] && [ "$(head -c 4 "$f")" = wOF2 ]; then echo "kept fonts/$1"; return; fi
  curl -fsSL -m 120 -o "$f.tmp" "$2"
  [ "$(head -c 4 "$f.tmp")" = wOF2 ] || { rm -f "$f.tmp"; echo "ABORT: $1 is not a woff2 font"; exit 1; }
  chmod 644 "$f.tmp"; mv -f "$f.tmp" "$f"; echo "downloaded fonts/$1 ($(du -h "$f" | cut -f1))"
}
font inter-latin.woff2         https://fonts.gstatic.com/s/inter/v21/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2
font inter-latin-ext.woff2     https://fonts.gstatic.com/s/inter/v21/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa25L7SUc.woff2
font jakarta-latin.woff2       https://fonts.gstatic.com/s/plusjakartasans/v12/LDIoaomQNQcsA88c7O9yZ4KMCoOg4Ko20yw.woff2
font jakarta-latin-ext.woff2   https://fonts.gstatic.com/s/plusjakartasans/v12/LDIoaomQNQcsA88c7O9yZ4KMCoOg4Ko40yyygA.woff2
ls -la "$D" "$D/fonts"
