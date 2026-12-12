# LX06 ledserver. Only hold one of the built-in voice effects, in RAM.
set -eu
umask 077
case "$1" in 0|1|2|3) want=$1 ;; *) exit 2 ;; esac
dir=/tmp/dsh-dialogue-led
mkdir -m 700 "$dir" 2>/dev/null || [ -d "$dir" ]
[ ! -L "$dir" ]
cd "$dir"
exec 9>lock
flock -x 9

read_state() {
    held=0
    deadline=0
    if [ -s lease ]; then read -r held deadline <lease; fi
    case "$held" in 0|1|2|3) ;; *) exit 2 ;; esac
    read -r uptime rest </proc/uptime
    now=${uptime%%.*}
}

release() {
    if [ "$held" != 0 ]; then
        ubus -t1 -S call led shut "{\"L\":$held}" >/dev/null
    fi
    : >lease
}

# The native service can clear its thinking effect after a few seconds.
# Reapply only if the lamp is free. Never clear unrelated system effects.
refresh() {
    [ ! -f /tmp/mipns/mute ] || return 0
    [ "$(cat /tmp/silent.flag 2>/dev/null || :)" != 1 ] || return 0
    status=$(ubus -t1 -S call led status) || return 1
    [ "$status" = '{"info":""}' ] || return 0
    ubus -t1 -S call led show "{\"L\":$held}" >/dev/null
}

# Detach a single bounded watcher, even if the host disappears mid-turn.
watch() {
    trap '' HUP
    exec 9>lock
    while sleep 0.5; do
        flock -x 9
        read_state
        if [ "$held" = 0 ] || [ "$now" -ge "$deadline" ] || [ -f /tmp/mipns/mute ]; then
            release || :
            exit 0
        fi
        refresh || :
        flock -u 9
    done
}

read_state
if [ "$held" != "$want" ]; then release; fi
if [ "$want" != 0 ]; then
    held=$want
    echo "$held $((now + 8))" >lease
    # The watcher keeps fd 8 locked for its lifetime, not the command lock.
    exec 8>watcher
    if flock -n 8; then
        # BusyBox ash saves the original pipes for a redirected function.
        # Replace them permanently in the subshell so run_shell can return.
        (exec </dev/null >/dev/null 2>&1; watch) &
    fi
    refresh
fi
