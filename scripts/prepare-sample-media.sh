#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 3 || ! -f "$1" || ( "$3" != 25 && "$3" != 30 ) ]]; then
  echo "Usage: bash scripts/prepare-sample-media.sh SOURCE OUTPUT_DIRECTORY 25|30" >&2
  exit 1
fi

source_path="$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")"
output_parent=$(dirname "$2")
output_name=$(basename "$2")
fps=$3
script_directory=$(cd "$(dirname "$0")" && pwd -P)

read -r width height sar matrix transfer primaries < <(
  ffprobe -v error -select_streams v:0 \
    -show_entries stream=width,height,sample_aspect_ratio,color_space,color_transfer,color_primaries \
    -of csv=p=0 "$source_path" | tr ',' ' '
)
if [[ ! "$width" =~ ^[0-9]+$ || ! "$height" =~ ^[0-9]+$ || ( "$sar" != 1:1 && "$sar" != N/A ) \
  || "$matrix,$transfer,$primaries" != 'bt709,bt709,bt709' ]] \
  || (( height < 720 || width * 9 != height * 16 )); then
  echo 'Expected a 16:9 BT.709 source of at least 720p with square or unspecified pixel aspect ratio.' >&2
  exit 1
fi
if [[ -n "$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "$source_path")" ]]; then
  echo 'Source has sound. Choose how to package the soundtrack before encoding.' >&2
  exit 1
fi

mkdir -p "$output_parent"
output="$(cd "$output_parent" && pwd -P)/$output_name"
lock="$output.lock"
mkdir "$lock" || exit 1
work=""
cleanup() {
  if [[ -n "$work" && -d "$work" ]]; then rm -rf -- "$work"; fi
  rmdir "$lock"
}
trap cleanup EXIT
if [[ -e "$output" || -L "$output" ]]; then
  echo "Package already exists at $output." >&2
  exit 1
fi
work=$(mktemp -d "$(dirname "$output")/.${output_name}.XXXXXX")
(
  cd "$work"
  split="[0:v:0]fps=$fps,scale=1280:720:flags=lanczos,setsar=1,split=3[low][mid][v720]"
  scale="[low]scale=640:360:flags=lanczos[v360];[mid]scale=960:540:flags=lanczos[v540]"
  ffmpeg -hide_banner -loglevel error -nostdin -xerror -threads 4 -i "$source_path" \
    -filter_complex_threads 2 -filter_complex "$split;$scale" \
    -map '[v360]' -map '[v540]' -map '[v720]' -an -sn -dn \
    -map_metadata -1 -map_metadata:s:v -1 -map_chapters -1 \
    -c:v libx264 -threads:v 2 -preset fast -profile:v main -pix_fmt yuv420p \
    -color_range tv -colorspace bt709 -color_trc bt709 -color_primaries bt709 \
    -b:v:0 380k -maxrate:v:0 450k -bufsize:v:0 760k \
    -b:v:1 850k -maxrate:v:1 1050k -bufsize:v:1 1700k \
    -b:v:2 1600k -maxrate:v:2 1900k -bufsize:v:2 3200k \
    -g "$((fps * 2))" -keyint_min "$((fps * 2))" -sc_threshold 0 -flags +cgop \
    -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_type fmp4 \
    -hls_flags independent_segments \
    -hls_fmp4_init_filename init.mp4 -hls_segment_filename '%v/segment-%03d.m4s' \
    -master_pl_name master.m3u8 -var_stream_map 'v:0,name:360p v:1,name:540p v:2,name:720p' \
    '%v/index.m3u8'
)
node "$script_directory/finalize-hls-master.mjs" "$work"
mv -n "$work" "$output"
if [[ -d "$work" ]]; then
  echo "Could not install package at $output." >&2
  exit 1
fi
echo "Generated $output/master.m3u8"
