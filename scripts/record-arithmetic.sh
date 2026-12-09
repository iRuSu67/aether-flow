#!/usr/bin/env bash
set -euo pipefail

repo=$PWD
work=$(mktemp -d "$RUNNER_TEMP/arithmetic-demo.XXXXXX")
project=$work/arithmetic
out=$RUNNER_TEMP/recordings
mkdir -p "$project" "$out" "$work/profile/User"
cd "$project"
printf '{"private":true,"type":"module"}\n' > package.json
for pkg in core cli; do npm pack "$repo/packages/$pkg" --silent >/dev/null; done
npm install --ignore-scripts --no-audit --no-fund ./*.tgz >/dev/null
export PATH="$project/node_modules/.bin:$PATH"
export DISPLAY=:$((97+${1:-0})) TERM=xterm-256color
Xvfb "$DISPLAY" -screen 0 1920x1080x24 -nolisten tcp >"$work/display.log" 2>&1 &
for ((i=0;i<30;i++)); do xdpyinfo >/dev/null 2>&1 && break; sleep 1; done
openbox >"$work/wm.log" 2>&1 &
sleep 1
export PS1='demo $ '
socket=arithmetic-${1:-0}
tmux -L "$socket" -f /dev/null new-session -d -s demo -c "$project" 'exec bash --noprofile --norc -i'
mux() { tmux -L "$socket" "$@"; }
trap 'mux kill-server >/dev/null 2>&1 || true; jobs -pr | xargs -r kill 2>/dev/null || true' EXIT
mux set -g status off
xterm -T 'AetherFlow' -fa 'DejaVu Sans Mono' -fs 20 -bg '#131820' -fg '#e6edf3' -cr '#9fc4ca' -b 28 -e tmux -L "$socket" attach -t demo >"$work/xterm.log" 2>&1 &
wid=$(xdotool search --sync --name '^AetherFlow$' | tail -1)
wmctrl -ir "$wid" -b add,fullscreen
sleep 2
pane() { mux capture-pane -p -t demo; }
wait_text() {
  local expr=$1 label=$2
  for ((i=0;i<180;i++)); do
    if pane | grep -Eq "$expr"; then echo "Verified $label"; return; fi
    if pane | grep -Eq '^aether: '; then echo "CLI failed at $label"; return 41; fi
    sleep 1
  done
  echo "Timed out at $label"; return 1
}
type_cli() {
  local line=$1
  # One real terminal command, delivered as keystrokes at a legible speed.
  xdotool type --clearmodifiers --delay 42 -- "$line"
  sleep 1
  xdotool key Return
}
start_video() {
  ffmpeg -nostdin -loglevel error -y -f x11grab -draw_mouse 0 -framerate 12 -video_size 1920x1080 -i "$DISPLAY" \
    -c:v libx264 -threads 2 -preset ultrafast -crf 18 -pix_fmt yuv420p "$work/$1.mkv" >"$work/encoder.log" 2>&1 &
  encoder=$!
  SECONDS=0
  sleep 2
  kill -0 "$encoder"
}
stop_video() { kill -INT "$encoder"; wait "$encoder" || [[ $? == 255 ]]; }
encode() {
  ffmpeg -nostdin -loglevel error -y -i "$work/$1.mkv" -vf "$3" -c:v libx264 -threads 2 -preset medium \
    -crf 21 -pix_fmt yuv420p -movflags +faststart "$out/$2.mp4"
}
cli_name=AetherFlow-01-Live-CLI
ide_name=AetherFlow-02-SDK-in-VS-Code
start_video cli
type_cli 'aether repl'
wait_text 'Enter a goal' startup
sleep 3
type_cli '/help'
sleep 4
help_frame=$SECONDS
sleep 4
type_cli '/clear'
type_cli '/synth add Add the numbers args.input.a and args.input.b. Return just the number, with no wrapper object. --check {"args":{"input":{"a":2,"b":3}},"expected":5}'
start1=$SECONDS
wait_text 'Verified add in' creation
end1=$SECONDS
sleep 4
type_cli '/exec add {"input":{"a":2,"b":3}}'
wait_text '^5[[:space:]]*$' first-sum
sleep 5
type_cli '/save add'
wait_text 'Saved add in' first-save
sleep 4
type_cli '/clear'
type_cli '/edit add Accept numeric strings and include optional third operand args.input.c in the sum. --check {"args":{"input":{"a":"2","b":3,"c":1}},"expected":6}'
start2=$SECONDS
wait_text 'Updated add\.' revision
end2=$SECONDS
sleep 4
type_cli '/exec add {"input":{"a":"2","b":3,"c":1}}'
wait_text '^6[[:space:]]*$' revised-sum
sleep 5
type_cli '/save add --replace'
wait_text 'Saved add in' revised-save
sleep 6
stop_video
# Cut only the middle of measured idle waits, keeping both the submission and response.
filter=null
for span in "$start1 $end1" "$start2 $end2"; do
  read -r start end <<<"$span"
  if ((end-start>18)); then filter+=",select='not(between(t,$((start+7)),$((end-4))))'"; fi
done
encode cli "$cli_name" "$filter,setpts=N/(12*TB)"
mux send-keys -t demo '/exit' Enter
docker stop local-ollama >/dev/null
echo 'Ollama stopped before fresh SDK lookup.'
wmctrl -ir "$wid" -b remove,fullscreen
xdotool windowminimize "$wid"
cat > demo.mjs <<'JS'
import { AetherKernel } from '@aether-flow/core';

const aether = new AetherKernel();
const add = await aether.loadTool('add');

const input = { a: '7', b: 4, c: 2 };
const sum = await add({ input });
console.log('Sum:', sum);

await aether.stop();
JS
export DEMO_PROJECT="$project"
cat > "$work/terminal.rc" <<'RC'
cd "$DEMO_PROJECT"
PS1='demo $ '
touch "$DEMO_PROJECT/.ide-terminal-ready"
RC
jq -n --arg cwd "$project" --arg rc "$work/terminal.rc" '{
  "workbench.startupEditor":"none","workbench.tips.enabled":false,"breadcrumbs.enabled":false,
  "update.mode":"none","telemetry.telemetryLevel":"off","editor.minimap.enabled":false,
  "workbench.colorTheme":"Default Dark Modern","editor.fontSize":30,
  "editor.lineHeight":43,"terminal.integrated.fontSize":27,
  "terminal.integrated.cwd":$cwd,"terminal.integrated.shellIntegration.enabled":false,
  "terminal.integrated.profiles.linux":{"Demo":{"path":"/bin/bash","args":["--rcfile",$rc,"-i"]}},
  "terminal.integrated.defaultProfile.linux":"Demo","window.menuBarVisibility":"hidden",
  "workbench.secondarySideBar.defaultVisibility":"hidden","chat.disableAIFeatures":true,
  "workbench.layoutControl.enabled":false,"window.commandCenter":false,
  "workbench.activityBar.location":"hidden","workbench.editor.enablePreview":false
}' > "$work/profile/User/settings.json"
unset PROVIDER OLLAMA_MODEL OLLAMA_BASE_URL
code --new-window --disable-extensions --disable-gpu --user-data-dir "$work/profile" "$project/demo.mjs" >"$work/editor.log" 2>&1 &
editor=$(timeout 60 xdotool search --sync --onlyvisible --name 'demo.mjs' | tail -1)
wmctrl -ia "$editor"
wmctrl -ir "$editor" -b add,fullscreen
sleep 5
screen_text() {
  ffmpeg -nostdin -loglevel error -y -f x11grab -video_size 1920x1080 -i "$DISPLAY" -frames:v 1 "$work/read.png"
  cp "$work/read.png" "$RUNNER_TEMP/editor-diagnostic.png"
  tesseract "$work/read.png" stdout --psm 6 2>/dev/null
}
screen_text >"$work/editor.txt"
if ! grep -qi 'loadTool' "$work/editor.txt"; then echo 'Editor source visibility check failed'; exit 1; fi
xdotool key Escape ctrl+shift+p
sleep 1
xdotool type --clearmodifiers 'Terminal: Create New Terminal'
sleep 1
xdotool key Return
sleep 2
# Accept VS Code's normal trust prompt for this disposable demo window only.
if screen_text | grep -Eiq 'trust the authors|Trust Workspace'; then
  xdotool mousemove 1080 637 click 1 mousemove 1900 1050
fi
for ((i=0;i<20;i++)); do [[ -f .ide-terminal-ready ]] && break; sleep 1; done
test -f .ide-terminal-ready || { screen_text >/dev/null; echo 'VS Code terminal did not start'; exit 1; }
xdotool key ctrl+j
sleep 2
start_video ide
sleep 14
ide_source=$SECONDS
sleep 4
xdotool key ctrl+grave
sleep 4
xdotool type --clearmodifiers --delay 150 'node demo.mjs'
sleep 2
xdotool key Return
for ((i=0;i<20;i++)); do
  screen_text >"$work/result.txt"
  if grep -Eiq 'Sum[[:punct:] ]+13' "$work/result.txt"; then break; fi
  sleep 1
done
grep -Eiq 'Sum[[:punct:] ]+13' "$work/result.txt" || {
  echo 'IDE terminal arithmetic result not visible'
  for category in 'Cannot find' 'Error' 'Restricted Mode' 'not found' 'node demo' 'Sum' 'demo \$'; do
    if grep -iq "$category" "$work/result.txt"; then echo "Screen category: $category"; fi
  done
  exit 1
}
ide_result=$((SECONDS+2))
sleep 17
stop_video
encode ide "$ide_name" null

check_frame() {
  local name=$1 time=$2 pattern=$3 label=$4
  ffmpeg -nostdin -loglevel error -y -ss "$time" -i "$out/$name.mp4" -frames:v 1 "$work/decoded.png"
  tesseract "$work/decoded.png" "$work/decoded" --psm 6 2>/dev/null
  grep -Eiq "$pattern" "$work/decoded.txt" || { echo "Decoded frame unreadable: $label"; exit 1; }
  echo "Verified decoded frame: $label"
  cp "$work/decoded.png" "$work/$label.png"
}
check_frame "$cli_name" "$help_frame" 'Revise and verify|Create and verify' CLI-help
check_frame "$ide_name" "$ide_source" 'loadTool' SDK-source
check_frame "$ide_name" "$ide_result" 'Sum[[:punct:] ]+13' IDE-terminal
ffmpeg -nostdin -loglevel error -y -i "$work/CLI-help.png" -i "$work/IDE-terminal.png" \
  -filter_complex '[0:v]scale=1200:-1[a];[1:v]scale=1200:-1[b];[a][b]vstack' -frames:v 1 "$RUNNER_TEMP/editor-diagnostic.png"
for mp4 in "$out"/*.mp4; do
  ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height:format=duration,size -of compact "$mp4"
  test "$(stat -c %s "$mp4")" -lt 15728640
done
