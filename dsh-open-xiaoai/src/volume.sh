# LX06 mixes aplay through the system volume. Keep the user's level in RAM
# while a clip owns the mixer. Both the panel and the watchdog use this lock.
set -eu
umask 077
dir=/tmp/dsh-voice-volume
mkdir -m 700 "$dir" 2>/dev/null || [ -d "$dir" ]
[ ! -L "$dir" ]
cd "$dir"
exec 9>lock
flock -x 9

valid() {
    case "$1" in 0|[1-9]|[1-9][0-9]|100) return 0 ;; *) return 1 ;; esac
}

get() {
    current=$(mphelper volume_get)
    valid "$current"
}

set_level() {
    valid "$1"
    mphelper volume_set "$1" 0 >/dev/null
    get
}

load() {
    owner=
    if [ -s lease ]; then
        read -r owner base applied <lease
        valid "$base" && valid "$applied" || exit 1
    fi
}

save() {
    echo "$owner $base $applied" >next
    mv next lease
}

# A physical button or another controller always takes precedence.
restore() {
    if [ "$current" = "$applied" ] && [ "$current" != "$base" ]; then
        set_level "$base"
    fi
    : >lease
}

watch() {
    trap '' HUP
    exec 9>lock
    while [ "$2" -gt 0 ]; do
        if [ -f "extend-$1" ]; then
            rm -f "extend-$1"
            set -- "$1" 10
        fi
        sleep 1
        read -r active rest <lease || exit 0
        [ "$active" = "$1" ] || exit 0
        set -- "$1" "$(($2 - 1))"
    done
    flock -x 9
    load
    if [ "$owner" = "$1" ]; then
        get
        restore
    fi
}

load
get
case "$1" in
    begin)
        valid "$3"
        if [ -n "$owner" ]; then restore; fi
        owner=$2
        base=$current
        applied=$3
        save
        # Close the RPC pipes and release the inherited lock in the child.
        (exec </dev/null >/dev/null 2>&1 9>&-; watch "$2" "$4") &
        if [ "$current" != "$applied" ]; then
            set_level "$applied"
            # Some firmware rounds a requested percentage to a mixer step.
            applied=$current
            save
        fi
        ;;
    extend)
        if [ "$owner" = "$2" ]; then : >"extend-$2"; fi
        ;;
    end)
        rm -f "extend-$2"
        if [ "$owner" = "$2" ]; then restore; fi
        ;;
    read|set)
        if [ -n "$owner" ] && [ "$current" = "$applied" ]; then
            if [ "$1" = set ]; then
                valid "$2"
                base=$2
                save
            fi
            echo "$base"
        else
            if [ "$1" = set ]; then
                : >lease
                set_level "$2"
            fi
            echo "$current"
        fi
        ;;
    *) exit 2 ;;
esac
