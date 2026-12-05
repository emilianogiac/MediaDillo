#!/usr/bin/env bash
# Install nightly systemd user timers: refresh the manifest, then sign new files.
# usage: install-timers.sh ROOT STATE_DIR HH:MM   (time in the host's time zone)
set -euo pipefail

[ $# -eq 3 ] || {
    echo "usage: $0 ROOT STATE_DIR HH:MM" >&2
    exit 2
}
root=$1
state=$(realpath "$2")
at=$3
script=$(realpath "$(dirname "$0")/manifest.py")
units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
[[ $at =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || {
    echo "time must be HH:MM" >&2
    exit 2
}
minutes=$(((10#${at%:*} * 60 + 10#${at#*:} + 30) % 1440))
sign_at=$(printf '%02d:%02d' $((minutes / 60)) $((minutes % 60)))
mkdir -p "$units"

# Signing can run for days, so it has its own unit: a running signer must not
# stop the nightly refresh.
for job in refresh sign; do
    cat >"$units/media-manifest-$job.service" <<EOF
[Unit]
Description=Media manifest: $job

[Service]
Type=simple
Nice=10
ExecStart=/usr/bin/python3 "$script" $job "$root" --state "$state"
StandardOutput=append:$state/$job.log
StandardError=append:$state/$job.log
EOF
    when=$at
    boot=""
    if [ "$job" = sign ]; then
        when=$sign_at
        boot="OnBootSec=15min"
    fi
    cat >"$units/media-manifest-$job.timer" <<EOF
[Unit]
Description=Media manifest: nightly $job

[Timer]
OnCalendar=*-*-* $when:00
$boot
Persistent=true

[Install]
WantedBy=timers.target
EOF
done

systemctl --user daemon-reload
systemctl --user enable --now media-manifest-refresh.timer media-manifest-sign.timer
if [ "$(loginctl show-user "$(id -un)" -p Linger --value)" != yes ]; then
    loginctl enable-linger "$(id -un)" ||
        echo "WARNING: lingering is off; timers only run while you are logged in" >&2
fi
systemctl --user list-timers 'media-manifest-*' --no-pager
