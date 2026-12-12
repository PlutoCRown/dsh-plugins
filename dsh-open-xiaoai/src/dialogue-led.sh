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

# LX06 may report an effect as queued without actually displaying it if a
# shut is still in progress. Hand over directly when our effect is in front.
show() {
    [ ! -f /tmp/mipns/mute ] || return 0
    [ "$(cat /tmp/silent.flag 2>/dev/null || :)" != 1 ] || return 0
    status=$(ubus -t1 -S call led status) || return 1
    if [ "$status" != '{"info":""}' ]; then
        [ "$1" != "$held" ] && [ "$held" != 0 ] || return 0
        current=$(echo "$status" | jsonfilter -e '@.info' | jsonfilter -e '@.effect[0].type') || return 1
        [ "$current" = "$held" ] || return 0
    fi
    ubus -t1 -S call led show "{\"L\":$1}" >/dev/null
    if [ "$1" != "$held" ] && [ "$held" != 0 ]; then sleep 0.1; fi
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
        show "$held" || :
        flock -u 9
    done
}

read_state
if [ "$held" != "$want" ]; then
    if [ "$held" != 0 ] && [ "$want" != 0 ]; then show "$want"; fi
    release
fi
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
    show "$held"
fi
