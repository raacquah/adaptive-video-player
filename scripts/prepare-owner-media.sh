#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || ! -f "$1" ]]; then
  echo "Usage: bash scripts/prepare-owner-media.sh /path/to/source.mov" >&2
  exit 1
fi
source_path="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
color=$(ffprobe -v error -select_streams v:0 \
  -show_entries stream=color_space,color_transfer,color_primaries \
  -of csv=p=0 "$source_path")
if [[ "$color" != 'bt2020nc,arib-std-b67,bt2020' ]]; then
  echo "Expected an HLG/BT.2020 source. Found: $color" >&2
  exit 1
fi

cd "$(dirname "$0")/.."
mkdir -p media/test
output=media/test/owner-video
if [[ -e "$output" || -L "$output" ]]; then
  echo "Package already exists at $output. Move it aside before regenerating." >&2
  exit 1
fi

work=$(mktemp -d media/test/.owner-video.XXXXXX)
trap 'rm -rf -- "$work"' EXIT
(
  cd "$work"
  # Convert the HLG base layer to BT.709 once, then scale the same SDR frames for each rendition.
  # FFmpeg's perceptual intent applies the tone and gamut mapping in the scaler.
  sdr='scale=w=1280:h=720:flags=lanczos:in_color_matrix=bt2020:in_primaries=bt2020:in_transfer=arib-std-b67:out_color_matrix=bt709:out_primaries=bt709:out_transfer=bt709:out_range=tv:intent=perceptual'
  fps_and_color="fps=30,${sdr},format=yuv420p10le,setsar=1,sidedata=mode=delete"
  ffmpeg -hide_banner -loglevel error -nostdin -xerror -i "$source_path" \
    -filter_complex "[0:v:0]${fps_and_color},split=3[low][mid][high];[low]scale=640:360:flags=lanczos,format=yuv420p[v360];[mid]scale=960:540:flags=lanczos,format=yuv420p[v540];[high]format=yuv420p[v720]" \
    -map '[v360]' -map '[v540]' -map '[v720]' -an \
    -map_metadata -1 -map_metadata:s:v -1 -map_chapters -1 \
    -c:v libx264 -preset fast -profile:v main -pix_fmt yuv420p \
    -color_range tv -colorspace bt709 -color_trc bt709 -color_primaries bt709 \
    -x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709 \
    -b:v:0 650k -maxrate:v:0 800k -bufsize:v:0 1300k \
    -b:v:1 1200k -maxrate:v:1 1500k -bufsize:v:1 2400k \
    -b:v:2 2200k -maxrate:v:2 2700k -bufsize:v:2 4400k \
    -g 60 -keyint_min 60 -sc_threshold 0 -flags +cgop \
    -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_type fmp4 \
    -hls_flags independent_segments \
    -hls_fmp4_init_filename init.mp4 -hls_segment_filename '%v/segment-%03d.m4s' \
    -master_pl_name master.m3u8 -var_stream_map 'v:0,name:360p v:1,name:540p v:2,name:720p' \
    '%v/index.m3u8'
)
node scripts/finalize-hls-master.mjs "$work"
mv "$work" "$output"
echo "Generated $output/master.m3u8"
