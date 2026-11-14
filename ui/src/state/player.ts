import { bridge, mpris, music_dir } from '../lib/bridge'
import { hold_position, position, set_position, set_running } from '../lib/clock'
import { as_info, type TrackInfo } from '../lib/lastfm'
import { asked } from '../lib/names'
import { save_playback, type Shuffle } from '../lib/prefs'
import { create_store } from '../lib/store'
import { listed_now, queue_now } from './derive'
import {
    album_of,
    artist_of,
    fetch_songs,
    library,
    next_playlist_name,
    sync_liked,
    sync_playlists,
    tag_title_of,
    title_of,
} from './library'
import { saved_playback, ui } from './ui'

export type PlayerState = {
    current: string | null
    paused: boolean
    looped: boolean
    length: number
    volume: number
    // what unmuting goes back to, so the level survives a trip through zero
    prev_volume: number
    shuffle_mode: Shuffle
    // the order itself, kept apart from the mode: it is dealt once, by a click,
    // and then it is the queue until something asks for another one
    shuffled: string[] | null
    // the section a track was started from, when that is not the listing on
    // screen: next/prev stay inside the one that was opened
    scope: string[] | null
    // a queue built by hand. it holds the current track at its head and wraps,
    // so the chosen run keeps playing until it is cleared
    manual_queue: string[] | null
    // what lrclib and last.fm said, each held by the track it belongs to, so an
    // answer that lands after the song changed is not read as this one's
    sheet_for: { song: string; text: string } | null
    info_for: { song: string; info: TrackInfo | null } | null
    // drift: a fenced stretch in front of the queue - see the drift block below
    drift: string[]
    crossing: string | null
    drift_return: string | null
    drifted: string[]
    // what was played lately, the latest first: home's "recently played"
    recent: string[]
}

// the history is this machine's own, like the layout: kept in the page's storage
const RECENT_KEY = 'yugen.recent'
const RECENT_MAX = 50

function stored_recent(): string[] {
    try {
        const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
        return Array.isArray(value) ? value.filter((name) => typeof name === 'string').slice(0, RECENT_MAX) : []
    } catch {
        return []
    }
}

function remember(name: string) {
    const recent = [name, ...player.get().recent.filter((other) => other !== name)].slice(0, RECENT_MAX)
    player.set({ recent })
    try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(recent))
    } catch {
        // storage unavailable: the history lasts the session
    }
}

export const player = create_store<PlayerState>({
    current: null,
    paused: false,
    looped: false,
    length: 0,
    volume: 1,
    prev_volume: 1,
    shuffle_mode: saved_playback?.shuffle ?? 'off',
    shuffled: null,
    scope: null,
    manual_queue: null,
    sheet_for: null,
    info_for: null,
    drift: [],
    crossing: null,
    drift_return: null,
    drifted: [],
    recent: stored_recent(),
})

// two runs that hold the same names in the same order. sections are rebuilt
// all the time, so identity says nothing about whether one has changed
const same_run = (a: string[] | null, b: string[] | null) =>
    a === b || (!!a && !!b && a.length === b.length && a.every((name, i) => name === b[i]))

/*
 * Repeat. toggle_loop() on the far side ignores what it is passed and flips the
 * flag on the sound that is loaded, and every play() loads a new sound with the
 * flag clear - so this side keeps its own copy of what the backend holds and
 * only calls across when the two have come apart.
 */
let loops = false

async function sync_loop(want: boolean) {
    if (loops === want) return

    loops = want
    await bridge().toggle_loop(want)
}

/*
 * The press is shown at once and the backend is told after - but only ever
 * the latest press. On a phone each call is a round trip through the app,
 * and when that side was slow a run of presses queued up behind it and then
 * played out one after another, every track of the run started and dropped
 * in turn while the page was told about each of them coming back. Now a
 * press made while one is still on its way replaces whatever was waiting:
 * the backend hears about the track the listener stopped on, once.
 */
let wanted: string | null = null
let sending: Promise<void> | null = null
// until when a move the backend reports on its own is taken as the echo of
// a play this side sent, rather than something the listener did elsewhere
let sent_until = 0
const ECHO_MS = 1500

export const play_in_flight = () => !!sending || performance.now() < sent_until

async function send_plays() {
    while (wanted) {
        const name = wanted
        wanted = null

        // the tags travel with the call: the backend needs them for the discord
        // status and this side has already read them
        const meta = library.get().meta[name] ?? []

        try {
            await bridge().play_music((await music_dir()) + name, meta[0] || name, meta[1] || '', meta[2] || '')
        } catch {
            // a track that will not load is passed over by the next poll
        }

        // pressed again while that was on its way: what follows it is not worth telling
        if (wanted) continue

        // what follows was worked out the moment the track was shown, before a
        // phone's playlist had it: told again now that it does, or the playlist
        // holds the one track and stops at its end
        told = ''
        void push_up_next()

        // the far side builds a new sound per track and the new one never loops
        loops = false
        await sync_loop(player.get().looped).catch(() => {})
        if (!wanted && player.get().current === name) set_position(0)
    }

    sent_until = performance.now() + ECHO_MS
}

export async function play_music(name: string) {
    // something else picked while a drifting track plays: it has crossed, and
    // whatever is still in the drift waits for the next skip
    const { crossing, drifted } = player.get()
    if (crossing && name !== crossing) player.set({ crossing: null, drift_return: null, drifted: [...drifted, crossing] })

    // what is playing is shown before the backend has loaded it: the dock,
    // the rows and the lock screen's page follow the press, not the load
    set_position(0)
    player.set({ current: name, paused: false })
    remember(name)

    wanted = name
    sending ??= send_plays().finally(() => {
        sending = null
    })

    await sending
}

// playing out of a section pins it: the bar, the queue and the shuffle walk
// these tracks until something is started from a listing again
export async function play_from(name: string, tracks: string[] | null) {
    const { scope, shuffle_mode } = player.get()
    const moved = !same_run(scope, tracks)

    player.set({ scope: tracks, manual_queue: null })

    // the order was dealt over the pool this is leaving, so a shuffle already
    // going gets a fresh one over the section being entered
    if (moved && shuffle_mode === 'listing') {
        player.set({ shuffled: await bridge().shuffle(tracks ?? listed_now()) })
    }

    await play_music(name)
}

// the head of a listing plays that listing, whatever the queue was holding
export async function play_listing(listed: string[]) {
    if (!listed.length) return

    player.set({ scope: null, manual_queue: null })

    if (player.get().shuffle_mode === 'listing') {
        const order = await bridge().shuffle(listed)

        player.set({ shuffled: order })
        await play_music(order[0] ?? listed[0])

        return
    }

    await play_music(listed[0])
}

// the button answers at once; the backend is told after (on a phone a call
// is a round trip through the app, and the icon waited on it)
export async function toggle_pause() {
    const { current, paused } = player.get()
    if (!current) return

    player.set({ paused: !paused })

    if (paused) await bridge().resume()
    else await bridge().stop()
}

export async function toggle_loop() {
    const want = !player.get().looped

    player.set({ looped: want })
    await sync_loop(want)
}

// the sound is parked at its end and stopped, so going round again is a seek
// and a start. with the flag on the track never reports finished at all.
async function replay() {
    await bridge().seek(0)
    await bridge().resume()

    set_position(0)
}

export function skip(offset: number) {
    const { current, drift, crossing, drift_return } = player.get()

    // forward, with something in the drift: that is what plays next
    if (offset > 0 && drift.length) return void enter_drift()

    // back from a drifting track is back to where the queue was left
    if (offset < 0 && crossing && drift_return) return void play_music(drift_return)

    const queue = queue_now()
    if (!queue.length) return

    // out of the drift, the queue carries on from where it was left
    const anchor = crossing ? (drift_return ?? current) : current
    const index = anchor ? queue.indexOf(anchor) : -1

    void play_music(queue[(index + offset + queue.length) % queue.length])
}

/*
 * Drift: a temporary playlist with a fence round it.
 *
 * Tracks are put into the drift (the track menu, or dragged onto it in the
 * queue panel). When the track playing ends, or next is pressed, the first
 * one in the drift plays - it is crossing - and once it is over it has left:
 * it is gone from the drift, not repeated, not kept. When the drift runs dry
 * the queue picks up exactly where it was left. Nothing in it is written to
 * disk; it lasts as long as the window. What has drifted through is
 * remembered for the session, so the whole run can be kept as a real
 * playlist after all (keep_drift).
 */
async function enter_drift() {
    const { drift, crossing, current, drift_return, drifted } = player.get()
    const [next, ...rest] = drift
    if (!next) return

    player.set({
        drift: rest,
        crossing: next,
        // the first one in remembers where the queue was left; the rest keep that
        drift_return: crossing ? drift_return : current,
        drifted: crossing ? [...drifted, crossing] : drifted,
    })

    await play_music(next)
}

export function add_to_drift(name: string) {
    const { current, drift, crossing } = player.get()
    if (drift.includes(name) || crossing === name) return

    player.set({ drift: [...drift, name] })

    // nothing playing: the drift starts at once
    if (!current) void enter_drift()
}

export function remove_from_drift(index: number) {
    player.set(({ drift }) => ({ drift: drift.filter((_, at) => at !== index) }))
}

export function move_in_drift(from: number, to: number) {
    const drift = [...player.get().drift]
    if (from === to || from < 0 || to < 0 || from >= drift.length || to >= drift.length) return

    const [moved] = drift.splice(from, 1)
    drift.splice(to, 0, moved)
    player.set({ drift })
}

export const clear_drift = () => player.set({ drift: [] })

// everything that went through the drift this session, what is crossing and
// what is still waiting, in the order it played, as a playlist of its own
export async function keep_drift() {
    const { drifted, crossing, drift } = player.get()
    const tracks = [...new Set([...drifted, ...(crossing ? [crossing] : []), ...drift])]
    if (!tracks.length) return

    const name = await next_playlist_name()
    await bridge().create_playlist(name)
    for (const track of tracks) await bridge().add_to_playlist(name, track)

    await sync_playlists()
    player.set({ drifted: [] })

    return name
}

export async function seek_to(seconds: number) {
    await bridge().seek(seconds)
    set_position(seconds)

    mpris(() => bridge().mpris_seeked(seconds))
}

export function nudge(seconds: number) {
    const { current, length } = player.get()
    if (!current || !length) return

    void seek_to(Math.min(Math.max(position() + seconds, 0), length))
}

// a drag on the progress bar: shown while it lasts, sent once it lets go
export const hold_seek = hold_position

export async function shuffle_into(mode: Shuffle) {
    player.set({ shuffle_mode: mode })

    if (mode === 'off') {
        player.set({ shuffled: null })
        return
    }

    // the backend owns the shuffling
    const pool = mode === 'all' ? library.get().songs : (player.get().scope ?? listed_now())
    player.set({ shuffled: await bridge().shuffle(pool) })
}

// off, then what is on screen, then everything, then off again
export const next_shuffle = (): Shuffle => {
    const mode = player.get().shuffle_mode
    return mode === 'off' ? 'listing' : mode === 'listing' ? 'all' : 'off'
}

export function play_next(name: string) {
    const { current, manual_queue } = player.get()

    if (!current) return void play_from(name, null)

    const base = (manual_queue ?? [current]).filter((song) => song !== name)
    const at = Math.max(base.indexOf(current), 0)

    player.set({ manual_queue: [...base.slice(0, at + 1), name, ...base.slice(at + 1)] })
}

export function add_to_queue(name: string) {
    const { current, manual_queue } = player.get()

    if (!current) return void play_from(name, null)

    player.set({ manual_queue: [...(manual_queue ?? [current]), name] })
}

// a whole album or mix after the one playing, or at the end, in its own
// order; with nothing playing it simply plays
export function queue_all(names: string[], next: boolean) {
    if (!names.length) return
    if (!player.get().current) return void play_from(names[0], names)

    if (next) for (const name of [...names].reverse()) play_next(name)
    else for (const name of names) add_to_queue(name)
}

export function remove_from_queue(index: number) {
    const order = player.get().manual_queue
    if (!order) return

    const next = order.filter((_, at) => at !== index)
    player.set({ manual_queue: next.length > 1 ? next : null })
}

export function move_in_queue(index: number, offset: number) {
    const order = player.get().manual_queue
    const to = index + offset

    if (!order || index < 1 || to < 1 || to >= order.length) return

    const next = [...order]
    ;[next[index], next[to]] = [next[to], next[index]]

    player.set({ manual_queue: next })
}

export const clear_queue = () => player.set({ manual_queue: null })

export function change_volume(v: number) {
    const volume = Math.max(0, Math.min(1, v))

    player.set(volume > 0 ? { volume, prev_volume: volume } : { volume })
    void bridge().set_volume(volume)
}

// silence is not a level to go back to, so a mute parks where the slider was.
// with nothing remembered - it was already at zero on the way up - it comes
// back at half
export function toggle_mute() {
    const { volume, prev_volume } = player.get()

    if (volume === 0) return change_volume(prev_volume > 0 ? prev_volume : 0.5)

    player.set({ prev_volume: volume })
    void bridge().set_volume(0)
    player.set({ volume: 0 })
}

export async function set_sharing(on: boolean) {
    // set rather than flipped, so a click landing twice cannot leave the two
    // sides disagreeing
    await bridge().set_activity(on)
    ui.set({ share_dc: on })
}

export async function remove_song(name: string) {
    await bridge().delete_song((await music_dir()) + name)

    if (player.get().current === name) player.set({ current: null })

    // nothing cascades on the disk side, so the dangling entries go here
    for (const [playlist, tracks] of Object.entries(library.get().playlists)) {
        if (tracks.includes(name)) await bridge().remove_from_playlist(playlist, name)
    }

    await fetch_songs()
    await sync_liked()
    await sync_playlists()
}

/*
 * Bringing the last track back. Nothing is loaded at startup and the backend
 * has no way to load a sound without starting it, so it is played and stopped
 * again - stop() is a pause, the cursor survives it, and seek() only wants a
 * loaded sound. What leaks out is one ipc round trip of audio.
 */
export async function restore(songs: string[]) {
    if (!saved_playback || player.get().current || !songs.includes(saved_playback.song)) return

    const { song, position: saved_at } = saved_playback
    const meta = library.get().meta[song] ?? []

    await bridge().play_music((await music_dir()) + song, meta[0] || song, meta[1] || '', meta[2] || '')
    await bridge().stop()

    const length = await bridge().get_length()

    // a cursor parked at the end trips is_finished, and the queue would move on
    // the moment the track is resumed
    const at = saved_at < length - 2 ? saved_at : 0
    if (at) await bridge().seek(at)

    set_position(at)
    player.set({ current: song, paused: true, length })
}

/*
 * What skip() would play, worked out ahead: the track it would go back to,
 * and the ones it would go forward through - the drift first, then the queue
 * from where it was left, round to its start. Handed to a phone's playlist
 * (set_up_next), which plays them in this order when the page cannot: with
 * the screen off its timers are frozen. Each time the playlist moves on its
 * own it says next or prev (mpris_command), and skip lands where it already is.
 */
const AHEAD = 20
let told = ''

async function push_up_next() {
    const tell = bridge().set_up_next
    const { current, drift, crossing, drift_return } = player.get()
    if (!tell || !current) return

    const queue = queue_now()
    const anchor = crossing ? (drift_return ?? current) : current
    const at = anchor ? queue.indexOf(anchor) : -1
    const n = queue.length

    const previous = crossing && drift_return ? drift_return : n ? queue[(at - 1 + n) % n] : ''
    const next = [...drift]
    for (let i = 1; n && i <= n && next.length < AHEAD; i++) next.push(queue[(at + i) % n])

    const key = JSON.stringify([current, previous, next])
    if (key === told) return
    told = key

    const dir = await music_dir()
    void tell(dir + current, previous && dir + previous, next.map((name) => dir + name)).catch(() => {})
}

function persist() {
    const { current, shuffle_mode } = player.get()
    if (!current) return

    const { view, selection } = ui.get()
    save_playback({ song: current, position: position(), view, selection, shuffle: shuffle_mode })
}

// position is the one property mpris never signals, so this rides the poller,
// and the backend only puts a signal on the bus when something else moved
function push_state() {
    const { current, paused, length, volume, looped, shuffle_mode } = player.get()
    const queued = queue_now().length > 1 || player.get().drift.length > 0

    mpris(() =>
        bridge().mpris_state(!!current && !paused, position(), length, volume, queued, queued, looped, shuffle_mode !== 'off'),
    )
}

// the cover rides along as the base64 the page already holds, so this is kept
// to the track changing rather than the once a second above
async function push_track(name: string | null) {
    if (!name) return mpris(() => bridge().mpris_track('', '', '', '', ''))

    const path = (await music_dir()) + name
    const cover = library.get().covers[name] ?? ''

    mpris(() => bridge().mpris_track(title_of(name), artist_of(name), album_of(name), path, cover))
}

// asked for every track that comes up: the backend keeps lyrics.json and
// answers off disk, which is the copy that outlives the window
function fetch_lyrics(song: string) {
    // by the title in the tags: one of the listener's own is not what lrclib knows it by
    const ask = asked(tag_title_of(song), artist_of(song))

    bridge()
        .get_lyrics(ask.track, ask.artist)
        .then((raw) => player.set({ sheet_for: { song, text: raw ?? '' } }))
        .catch(() => player.set({ sheet_for: { song, text: '' } }))
}

// only while the card is up - nothing else reads it, and info.json on the far
// side is what makes the second look free
function fetch_info(song: string) {
    const ask = asked(tag_title_of(song), artist_of(song))

    bridge()
        .get_info(ask.artist, ask.track)
        .then((raw) => player.set({ info_for: { song, info: as_info(raw ?? '') } }))
        .catch(() => player.set({ info_for: { song, info: null } }))
}

/*
 * The one poller, and everything that has to hear about the player changing.
 * Started once from the app's mount; returns its own teardown.
 */
export function start_player() {
    let last = player.get()
    let last_ui = ui.get()
    let last_meta = library.get().meta

    const on_player = () => {
        const now = player.get()

        if (now.current !== last.current || now.paused !== last.paused) {
            set_running(!!now.current && !now.paused)
        }

        if (now.current !== last.current) {
            void push_track(now.current)
            if (now.current) fetch_lyrics(now.current)
            if (now.current && ui.get().info_open) fetch_info(now.current)
            persist()
        }

        if (
            now.current !== last.current ||
            now.paused !== last.paused ||
            now.length !== last.length ||
            now.volume !== last.volume ||
            now.looped !== last.looped ||
            now.shuffle_mode !== last.shuffle_mode ||
            now.manual_queue !== last.manual_queue ||
            now.drift !== last.drift
        ) {
            push_state()
        }

        if (now.shuffle_mode !== last.shuffle_mode) persist()

        if (
            now.current !== last.current ||
            now.shuffled !== last.shuffled ||
            now.shuffle_mode !== last.shuffle_mode ||
            now.manual_queue !== last.manual_queue ||
            now.scope !== last.scope ||
            now.drift !== last.drift ||
            now.crossing !== last.crossing
        ) {
            void push_up_next()
        }

        last = now
    }

    const on_ui = () => {
        const now = ui.get()
        const { current } = player.get()

        if (now.info_open && !last_ui.info_open && current) fetch_info(current)
        if (now.view !== last_ui.view || now.selection !== last_ui.selection) {
            persist()
            // with nothing pinned the queue is what is listed, and that just changed
            void push_up_next()
        }

        last_ui = now
    }

    // retagged files are asked about again under their new names
    const on_library = () => {
        const { meta } = library.get()
        const { current } = player.get()

        if (meta !== last_meta && current && meta[current] !== last_meta[current]) {
            fetch_lyrics(current)
            void push_track(current)
        }

        last_meta = meta
    }

    const unsubscribe = [player.subscribe(on_player), ui.subscribe(on_ui), library.subscribe(on_library)]

    // one poll at a time: when the far side is slow, ticks that piled up
    // behind it each read "finished" and each skipped - a run of tracks gone
    let polling = false

    const tick = async () => {
        const status = bridge().get_status
        const [at, length, finished] = status ? await status() : [await bridge().get_position(), await bridge().get_length(), await bridge().is_finished()]

        // a play on its way: what came back is about the track it replaces
        if (play_in_flight()) return

        set_position(at)
        player.set({ length })

        persist()
        push_state()

        if (!finished) return

        // miniaudio parks the cursor at the end of a track, so is_finished
        // drives the queue
        const { current, paused, looped } = player.get()
        if (!current || paused) return

        if (looped) await replay()
        else skip(1)
    }

    const interval = setInterval(() => {
        if (polling) return
        polling = true
        void tick()
            .catch(() => {})
            .finally(() => {
                polling = false
            })
    }, 1000)

    void bridge()
        .load_volume()
        .then((volume) => player.set(volume > 0 ? { volume, prev_volume: volume } : { volume }))

    // the flag is a ui preference, so the backend is told what it is on the way up
    void bridge().set_activity(ui.get().share_dc)

    return () => {
        clearInterval(interval)
        unsubscribe.forEach((off) => off())
    }
}

/*
 * A phone's playlist went to another track on its own - the last one ended,
 * or the lock screen skipped - and this is the track it is on now. Taken as
 * the one playing, without asking the backend to play it: it already is.
 * Absolute rather than "next" or "prev", since with the screen off the page
 * is asleep and these queue up; relative steps all worked out from the same
 * stale track, absolute ones leave the page on the right one whatever came in.
 */
export function adopt(name: string) {
    const { current, drift, crossing, drift_return, drifted } = player.get()
    if (!name || name === current) return
    // the playlist reporting a track this side just asked for, or one it
    // passed through on the way: the press is the truth until it has landed
    if (play_in_flight()) return
    remember(name)

    if (drift[0] === name) {
        // what skip would have done: the first of the drift crosses
        player.set({
            drift: drift.slice(1),
            crossing: name,
            drift_return: crossing ? drift_return : current,
            drifted: crossing ? [...drifted, crossing] : drifted,
        })
    } else if (crossing && name !== crossing) {
        player.set({ crossing: null, drift_return: null, drifted: [...drifted, crossing] })
    }

    set_position(0)
    player.set({ current: name, paused: false })
}

/*
 * MPRIS - the interface every panel, lock screen and media key reads a player
 * through. Controls come back from the backend through this.
 */
export function mpris_command(cmd: string, arg: number) {
    const { paused, length, looped } = player.get()

    if (cmd === 'playpause') void toggle_pause()
    else if (cmd === 'play' && paused) void toggle_pause()
    else if (cmd === 'pause' && !paused) void toggle_pause()
    // there is no stopped state - a track is always cued - so the closest
    // honest answer to Stop is a pause at the top of it
    else if (cmd === 'stop') {
        if (!paused) void toggle_pause()
        void seek_to(0)
    } else if (cmd === 'next') skip(1)
    else if (cmd === 'prev') skip(-1)
    else if (cmd === 'seek') void seek_to(Math.min(Math.max(position() + arg, 0), length))
    else if (cmd === 'position') void seek_to(Math.min(Math.max(arg, 0), length))
    else if (cmd === 'volume') change_volume(arg)
    else if (cmd === 'loop') {
        if (arg > 0 !== looped) void toggle_loop()
    } else if (cmd === 'shuffle') void shuffle_into(arg > 0 ? 'listing' : 'off')
}
