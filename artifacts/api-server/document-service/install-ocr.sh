#!/usr/bin/env bash
set -euo pipefail
dir="$HOME/.local/share/fte-ocr"
mkdir -p "$dir"
if [[ ! -f "$dir/eng.traineddata" ]]; then
  installer=(python3 -m pip)
  python3 -m pip --version >/dev/null 2>&1 || installer=(pip)
  "${installer[@]}" install --only-binary=:all: --target "$dir" tesserocr==2.13.0 Pillow==13.0.0
  curl -fsSL https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/eng.traineddata -o "$dir/eng.traineddata.part"
  mv "$dir/eng.traineddata.part" "$dir/eng.traineddata"
fi
echo "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2  $dir/eng.traineddata" | sha256sum -c -
