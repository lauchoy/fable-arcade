#!/bin/sh
set -eu
cd "$(dirname "$0")/../assets/scenes"

for poster in *.png; do
  ffmpeg -loglevel error -y -i "$poster" -c:v libwebp -quality 84 -compression_level 6 "${poster%.png}.webp"
done
