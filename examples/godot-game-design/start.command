#!/bin/zsh

set -uo pipefail

# One macOS Terminal process owns one game project and its Harness Web host.
launcher_dir="${0:A:h}"
repo_root="${launcher_dir:h:h}"
bundled_project="$launcher_dir/prototype"
harness_home="${DSH_HOME:-$HOME/.dsh}"
recent_project_link="$harness_home/game-launcher/last-project"
project_root="${DSH_GAME_PROJECT:-}"
project_kind="project"
web_port="${DSH_WEB_PORT:-3080}"
requested_port="$web_port"
tsx_loader="$repo_root/node_modules/tsx/dist/esm/index.mjs"
cli_entry="$repo_root/apps/cli/src/bin.ts"
platform_patch="$launcher_dir/cordis.yml"
frontend_index="$repo_root/apps/web/dist/index.html"

fail_launcher() {
  print -u2 -- "dsh game launcher: $1"
  print -u2 -- "Press Return to close this window."
  read -r
  exit 1
}

cancel_launcher() {
  print -- "dsh game launcher: project selection cancelled"
  exit 0
}

pick_project_folder() {
  local selected
  if ! selected="$(osascript \
    -e 'try' \
    -e 'set selectedFolder to choose folder with prompt "Select a Godot project folder containing project.godot / 选择包含 project.godot 的 Godot 项目文件夹"' \
    -e 'return POSIX path of selectedFolder' \
    -e 'on error number -128' \
    -e 'return ""' \
    -e 'end try')"; then
    return 1
  fi
  [[ -n "$selected" ]] || return 2
  print -rn -- "$selected"
}

choose_project() {
  local recent_project=""
  local selection
  local picker_status

  if [[ -L "$recent_project_link" && -f "$recent_project_link/project.godot" ]]; then
    recent_project="$(cd -- "$recent_project_link" 2>/dev/null && pwd -P)"
  fi

  if [[ -n "$recent_project" ]]; then
    selection="$(osascript \
      -e 'on run argv' \
      -e 'set recentProject to item 1 of argv' \
      -e 'try' \
      -e 'set selectedButton to button returned of (display dialog ("Choose the Godot project for this Harness process / 选择本次 Harness 使用的 Godot 项目。\n\nLast project / 上次项目：\n" & recentProject) buttons {"Open Example / 打开示例", "Choose Other… / 选择其他…", "Continue / 继续"} default button "Continue / 继续" with icon note)' \
      -e 'on error number -128' \
      -e 'return "cancel"' \
      -e 'end try' \
      -e 'if selectedButton is "Continue / 继续" then return "recent"' \
      -e 'if selectedButton is "Open Example / 打开示例" then return "example"' \
      -e 'return "choose"' \
      -e 'end run' -- "$recent_project")" || fail_launcher "the macOS project chooser failed"
  else
    selection="$(osascript \
      -e 'try' \
      -e 'set selectedButton to button returned of (display dialog "Choose the Godot project for this Harness process / 选择本次 Harness 使用的 Godot 项目。" buttons {"Cancel / 取消", "Open Example / 打开示例", "Choose Project… / 选择项目…"} default button "Choose Project… / 选择项目…" cancel button "Cancel / 取消" with icon note)' \
      -e 'on error number -128' \
      -e 'return "cancel"' \
      -e 'end try' \
      -e 'if selectedButton is "Open Example / 打开示例" then return "example"' \
      -e 'return "choose"')" || fail_launcher "the macOS project chooser failed"
  fi

  case "$selection" in
    recent) project_root="$recent_project" ;;
    example) project_root="$bundled_project" ;;
    choose)
      project_root="$(pick_project_folder)"
      picker_status=$?
      (( picker_status == 2 )) && cancel_launcher
      (( picker_status == 0 )) || fail_launcher "the macOS project chooser failed"
      ;;
    cancel) cancel_launcher ;;
    *) fail_launcher "the macOS project chooser returned an unknown selection" ;;
  esac
}

remember_project() {
  local recent_directory="${recent_project_link:h}"
  if ! mkdir -p -- "$recent_directory"; then
    print -u2 -- "dsh game launcher: warning: could not create recent-project directory $recent_directory"
    return
  fi
  if [[ -e "$recent_project_link" && ! -L "$recent_project_link" ]]; then
    print -u2 -- "dsh game launcher: warning: $recent_project_link is not a symlink; recent project was not updated"
    return
  fi
  if ! ln -sfn -- "$project_root" "$recent_project_link"; then
    print -u2 -- "dsh game launcher: warning: recent project was not updated"
  fi
}

if [[ -z "$project_root" ]]; then
  command -v osascript >/dev/null 2>&1 \
    || fail_launcher "osascript is required when DSH_GAME_PROJECT is not set"
  choose_project
fi

if [[ ! -f "$project_root/project.godot" ]]; then
  fail_launcher "no project.godot under $project_root; choose a Godot project root or set DSH_GAME_PROJECT"
fi
if [[ ! -f "$project_root/export_presets.cfg" ]] \
  || ! /usr/bin/grep -Eq '^[[:space:]]*name="Web"[[:space:]]*$' "$project_root/export_presets.cfg"; then
  fail_launcher "no Web preset in $project_root/export_presets.cfg; add a Godot Web export preset named Web"
fi
project_root="$(cd -- "$project_root" 2>/dev/null && pwd -P)" \
  || fail_launcher "cannot resolve project root $project_root"
bundled_project="$(cd -- "$bundled_project" 2>/dev/null && pwd -P)" \
  || fail_launcher "cannot resolve bundled project root $bundled_project"
if [[ "$project_root" == "$bundled_project" ]]; then
  project_kind="bundled-example"
fi
remember_project

if [[ ! "$web_port" =~ '^[0-9]+$' ]] || (( web_port < 1 || web_port > 65535 )); then
  fail_launcher "DSH_WEB_PORT must be an integer from 1 through 65535"
fi

while /usr/bin/nc -z -w 1 127.0.0.1 "$web_port" >/dev/null 2>&1; do
  if (( web_port == 65535 )); then
    fail_launcher "no free TCP port is available at or above $requested_port"
  fi
  (( web_port += 1 ))
done

if [[ "$web_port" != "$requested_port" ]]; then
  print -- "dsh game launcher: port $requested_port is busy; using $web_port"
fi

if [[ ! -f "$tsx_loader" ]]; then
  command -v pnpm >/dev/null 2>&1 \
    || fail_launcher "pnpm is required to install workspace dependencies"
  print -- "dsh game launcher: installing workspace dependencies"
  (cd -- "$repo_root" && pnpm install) \
    || fail_launcher "workspace dependency installation failed"
fi

if [[ ! -f "$frontend_index" ]]; then
  print -- "dsh game launcher: building the Harness frontend"
  (cd -- "$repo_root" && pnpm run build) \
    || fail_launcher "Harness frontend build failed"
fi

export TSX_TSCONFIG_PATH="$repo_root/tsconfig.json"
export DSH_GAME_PROJECT_KIND="$project_kind"

launch_args=(web --patch "$platform_patch" --port "$web_port")
if [[ "${DSH_NO_OPEN:-0}" == "1" ]]; then
  launch_args+=(--no-open)
fi

if [[ "$project_kind" == "bundled-example" ]]; then
  print -- "dsh game launcher: project $project_root (bundled example)"
else
  print -- "dsh game launcher: project $project_root"
fi
print -- "dsh game launcher: opening http://127.0.0.1:$web_port"
cd -- "$project_root" || fail_launcher "cannot enter project root $project_root"

node --import "$tsx_loader" "$cli_entry" "${launch_args[@]}"
launcher_status=$?
if (( launcher_status == 0 )); then
  exit 0
fi

if (( launcher_status != 130 )); then
  print -u2 -- "dsh game launcher: Harness stopped with status $launcher_status"
  print -u2 -- "Press Return to close this window."
  read -r
fi
exit "$launcher_status"
