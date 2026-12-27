#!/bin/sh
# Install one per-user job. The executable reads its own private configuration.
set -eu
umask 077
label=org.purduehackers.alexandria
app="$HOME/.local/share/alexandria"
logs="$HOME/Library/Logs/$label"
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
worker="${1:-bin/worker}"
test -x "$worker" || { echo "Build worker.main first." >&2; exit 1; }
test -f "$HOME/.config/alexandria/worker.env" || { echo "Configure the encoder host first." >&2; exit 1; }
mkdir -p "$app" "$logs" "$HOME/Library/LaunchAgents"
if test -e "$plist" || launchctl print "$domain/$label" >/dev/null 2>&1; then
  echo "A worker is already installed. See docs/deployment.md to upgrade." >&2
  exit 1
fi
install -m 700 "$worker" "$app/worker"
plutil -create xml1 "$plist"
plutil -insert Label -string "$label" "$plist"
plutil -insert ProgramArguments -array "$plist"
plutil -insert ProgramArguments.0 -string "$app/worker" "$plist"
plutil -insert ProcessType -string Background "$plist"
plutil -insert RunAtLoad -bool true "$plist"
plutil -insert StartCalendarInterval -dictionary "$plist"
plutil -insert StartCalendarInterval.Minute -integer 15 "$plist"
plutil -insert StandardOutPath -string "$logs/sync.log" "$plist"
plutil -insert StandardErrorPath -string "$logs/events.log" "$plist"
plutil -lint "$plist"
launchctl bootstrap "$domain" "$plist"
