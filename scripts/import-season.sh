#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
stage=''
mode='plan'
workbooks=()
while (($#)); do
  case "$1" in
    --stage) stage="${2:?--stage requires a name}"; shift 2 ;;
    --apply) mode='apply'; shift ;;
    --help|-h)
      printf 'Usage: %s --stage STAGE [--apply] [WORKBOOK.xlsx ...]\nDefault: preview all workbooks in previous_years/raw_data.\n' "$0"
      exit 0 ;;
    -* ) printf 'Unknown option: %s\n' "$1" >&2; exit 2 ;;
    * ) workbooks+=("$1"); shift ;;
  esac
done

if [[ -z "$stage" ]]; then
  printf 'Specify --stage to select an SST environment.\n' >&2
  exit 2
fi
if ((${#workbooks[@]} == 0)); then
  shopt -s nullglob
  workbooks=("$root"/previous_years/raw_data/*.xlsx)
fi

tmp_dir="$(mktemp -d)"
trap 'rm -f "$tmp_dir/workbooks.json" "$tmp_dir/import.cjs"; rmdir "$tmp_dir"' EXIT
umask 077
deno run --frozen --config "$root/scripts/deno.json" --allow-import=cdn.sheetjs.com \
  --allow-read "$root/scripts/read-workbook.ts" \
  "${workbooks[@]}" > "$tmp_dir/workbooks.json"

cd "$root"
node_modules/.bin/esbuild scripts/import-season.ts --bundle --platform=node --format=cjs \
  --tsconfig=tsconfig.functions.json --log-level=error --outfile="$tmp_dir/import.cjs"
node "$tmp_dir/import.cjs" "$stage" "$mode" "$tmp_dir/workbooks.json"
