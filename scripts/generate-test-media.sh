#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
case "${1:-}" in
  "") name=synthetic-motion; duration=10 ;;
  --experiment) name=synthetic-experiment; duration=150 ;;
  --audio) name=synthetic-audio; duration=12 ;;
  *) echo "Usage: bash scripts/generate-test-media.sh [--experiment | --audio]" >&2; exit 1 ;;
esac

source="testsrc2=size=1280x720:rate=30:duration=$duration"
audio_options=(-an)
variants='v:0,name:360p v:1,name:720p'
if [[ "$name" == synthetic-audio ]]; then
  # The square and tone share the same 200 ms pulse at 1, 3, 5, ... seconds.
  source+=",drawbox=x=(iw-w)/2:y=24:w=160:h=100:color=white:t=fill:enable='lt(mod(t+1,2),0.2)'[out0];"
  source+="aevalsrc='if(lt(mod(t+1,2),0.2),0.08*sin(2*PI*880*t),0)':s=48000:d=$duration[out1]"
  audio_options=(-map 0:a -map 0:a -c:a aac -profile:a aac_low -b:a 64k)
  variants='v:0,a:0,name:360p v:1,a:1,name:720p'
fi
mkdir -p media/test
output=media/test/$name
if [[ -e "$output" || -L "$output" ]]; then
  echo "Fixture already exists at $output. Move it aside before regenerating." >&2
  exit 1
fi

work=$(mktemp -d "media/test/.${name}.XXXXXX")
trap 'rmdir "$work" 2>/dev/null || true' EXIT
(
  cd "$work"
  ffmpeg -hide_banner -loglevel error -nostdin \
    -f lavfi -i "$source" \
    -filter_complex '[0:v]split=2[low][high];[low]scale=640:360:in_color_matrix=bt601:out_color_matrix=bt709[v360];[high]scale=1280:720:in_color_matrix=bt601:out_color_matrix=bt709[v720]' \
    -map '[v360]' -map '[v720]' "${audio_options[@]}" \
    -c:v libx264 -preset fast -profile:v main -pix_fmt yuv420p \
    -x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709 \
    -color_range tv -colorspace bt709 -color_trc bt709 -color_primaries bt709 \
    -b:v:0 650k -maxrate:v:0 750k -bufsize:v:0 1300k \
    -b:v:1 1800k -maxrate:v:1 2100k -bufsize:v:1 3600k \
    -g 60 -keyint_min 60 -sc_threshold 0 -flags +cgop \
    -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_type fmp4 \
    -hls_flags independent_segments \
    -hls_fmp4_init_filename init.mp4 -hls_segment_filename '%v/segment-%03d.m4s' \
    -master_pl_name master.m3u8 -var_stream_map "$variants" \
    '%v/index.m3u8'
)
node scripts/finalize-hls-master.mjs "$work"
mv "$work" "$output"
echo "Generated $output/master.m3u8"
