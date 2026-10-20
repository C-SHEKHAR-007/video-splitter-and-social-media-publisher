#!/usr/bin/env bash
# Generates the test videos in tests/fixtures/ (PLAN §13). Nothing binary is committed; re-run any time.
set -euo pipefail
OUT="$(cd "$(dirname "$0")/.." && pwd)/tests/fixtures"
mkdir -p "$OUT"
ff() { ffmpeg -hide_banner -loglevel error -y "$@"; }
BT709=(-colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv)
X264=(-c:v libx264 -preset veryfast -crf 18 -pix_fmt yuv420p)

# 1080p 29.97 fps, 30 s, frame number burned in, 1 kHz tone. The main accuracy fixture.
ff -f lavfi -i "testsrc2=s=1920x1080:r=30000/1001:d=30" -f lavfi -i "sine=f=1000:r=48000:d=30" \
  -vf "drawtext=text='%{frame_num}':fontsize=220:fontcolor=white:box=1:boxcolor=black:boxborderw=20:x=60:y=60" \
  "${X264[@]}" "${BT709[@]}" -c:a aac -b:a 128k -shortest "$OUT/burned_1080p2997.mp4"

# 720p 25 fps, 10 s, with audio.
ff -f lavfi -i "testsrc2=s=1280x720:r=25:d=10" -f lavfi -i "sine=f=440:r=48000:d=10" \
  "${X264[@]}" "${BT709[@]}" -c:a aac -shortest "$OUT/p720_25.mp4"

# SMPTE HD colour bars, 1080p 30 fps, 5 s, BT.709 tagged. For colour checks.
ff -f lavfi -i "smptehdbars=s=1920x1080:r=30:d=5" "${X264[@]}" "${BT709[@]}" -an "$OUT/bars_1080p30.mp4"

# No audio, 1080p 30 fps, 5 s.
ff -f lavfi -i "testsrc2=s=1920x1080:r=30:d=5" "${X264[@]}" "${BT709[@]}" -an "$OUT/noaudio_1080p30.mp4"

# Variable frame rate: 30 fps for 3 s, then every third frame dropped.
ff -f lavfi -i "testsrc2=s=1280x720:r=30:d=6" -vf "select='lt(n\,90)+not(mod(n\,3))'" -fps_mode vfr \
  "${X264[@]}" "${BT709[@]}" -an "$OUT/vfr_720p.mp4"

# 4:3 SD, untagged colour (exercises the bt601 default), with audio.
ff -f lavfi -i "testsrc2=s=640x480:r=30:d=5" -f lavfi -i "sine=f=660:r=48000:d=5" \
  "${X264[@]}" -c:a aac -shortest "$OUT/sd_4x3.mp4"

# Phone clip: 1920x1080 coded, rotated 90° by metadata, so it displays as 1080x1920.
ff -f lavfi -i "testsrc2=s=1920x1080:r=30:d=4" "${X264[@]}" "${BT709[@]}" -an "$OUT/.rot_src.mp4"
ff -display_rotation 90 -i "$OUT/.rot_src.mp4" -c copy "$OUT/rotated_phone.mp4"
rm -f "$OUT/.rot_src.mp4"

# Phone-style clip: HEVC (hvc1), 29.97 fps, 44.1 kHz AAC, rotated 90° by metadata → displays 1080×1920.
# Frame numbers are burned in so preview-copy frame accuracy can be checked.
ff -f lavfi -i "testsrc2=s=1920x1080:r=30000/1001:d=6" -f lavfi -i "sine=f=500:r=44100:d=6" \
  -vf "drawtext=text='%{frame_num}':fontsize=200:fontcolor=white:box=1:boxcolor=black:x=60:y=60" \
  -c:v libx265 -x265-params log-level=error -tag:v hvc1 -pix_fmt yuv420p "${BT709[@]}" -c:a aac -ar 44100 -shortest "$OUT/.phone_src.mp4"
ff -display_rotation 90 -i "$OUT/.phone_src.mp4" -c copy "$OUT/phone_hevc.mp4"
rm -f "$OUT/.phone_src.mp4"

# iPhone-style HDR: 10-bit HEVC, BT.2020 + HLG, made from SMPTE bars so colours can be checked after tone mapping.
ff -f lavfi -i "smptehdbars=s=1920x1080:r=30:d=3" \
  -vf "zscale=tin=bt709:pin=bt709:min=bt709:rin=tv:t=linear:npl=100:m=gbr:p=bt709,format=gbrpf32le,zscale=tin=linear:pin=bt709:min=gbr:t=arib-std-b67:p=bt2020:m=2020_ncl:r=tv:npl=100,format=yuv420p10le" \
  -c:v libx265 -x265-params log-level=error -tag:v hvc1 -pix_fmt yuv420p10le \
  -colorspace bt2020nc -color_primaries bt2020 -color_trc arib-std-b67 -color_range tv -an "$OUT/hdr_hlg.mp4"

# HEVC with open GOPs (x265's default), keyframe every 60 frames: stream copy at a cut drops frames,
# so fast split must refuse it.
ff -f lavfi -i "testsrc2=s=640x360:r=30000/1001:d=10" -f lavfi -i "sine=f=1000:r=48000:d=10" \
  -c:v libx265 -x265-params "log-level=error:keyint=60:min-keyint=60:scenecut=0" -tag:v hvc1 -c:a aac -shortest "$OUT/hevc_open_gop.mp4"

# 30 s with pauses in the audio at 12–13 s and 21.5–22 s (for "cut at the quietest moment").
ff -f lavfi -i "testsrc2=s=640x360:r=30:d=30" -f lavfi -i "sine=f=300:r=48000:d=30" \
  -af "volume='if(between(t,12,13)+between(t,21.5,22),0,1)':eval=frame" \
  -c:v libx264 -preset veryfast -g 30 -pix_fmt yuv420p -c:a aac -shortest "$OUT/pauses_30s.mp4"

# MKV whose audio (7 s) is longer than its video (5 s, 150 frames): the timeline must show 150 frames.
ff -f lavfi -i "testsrc2=s=320x240:r=30:d=5" -f lavfi -i "sine=d=7" -c:v libx264 -c:a aac "$OUT/mkv_long_audio.mkv"

# WebM written as a stream (like a browser screen recording): no duration in the metadata at all.
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc2=s=320x240:r=30:d=4" -c:v libvpx -deadline realtime -f webm pipe:1 > "$OUT/streamed.webm"

# Logo: 512×512 RGBA PNG, a gold disc on transparency.
ff -f lavfi -i "color=c=black@0:s=512x512,format=rgba" \
  -vf "geq=r='255':g='196':b='0':a='if(lt(hypot(X-256\,Y-256)\,240)\,255\,0)'" -frames:v 1 "$OUT/logo.png"

ls -la "$OUT"
