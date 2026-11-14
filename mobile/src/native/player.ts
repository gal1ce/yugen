import { createAudioPlaylist, setAudioModeAsync, type AudioPlaylist, type AudioPlaylistStatus } from 'expo-audio'
import { File, Paths } from 'expo-file-system'
import { entry_of, metadata, small_cover } from './library'
import { load, save } from './store'

/*
 * SoundManager, on a phone. The queue is still the interface's - shuffle, the
 * manual queue, the drift - but a phone cannot leave it all to the page: with
 * the screen off Android freezes the WebView's timers, so nothing would poll
 * is_finished and nothing would play next. So the voice is a playlist, and the
 * page keeps it stocked (set_up_next): the track before, the one playing and
 * the next ones in the page's own order. Tracks run into each other here, with
 * the screen off or on, and the lock screen's previous and next walk the same
 * list.
 *
 * Whenever the playlist moves on its own - a track ended, the lock screen -
 * the page is told which track it is on now (__yugen_now) and takes it as
 * the one playing. The lock screen's play and pause reach the page the way
 * MPRIS reaches it on the desktop (__yugen_mpris).
 */

let voice: AudioPlaylist | null = null
// the path of every item in the playlist, in its order
let paths: string[] = []
// the track the page and the lock screen were last told is up
let up = ''
let finished = false
// what the page last asked for; a change it did not ask for came from outside
let wanted_playing = false
// a command from the page sets the playlist moving - cleared, loaded, started -
// and for a moment its reports are of that, not of anything outside: a
// track just asked for was read as paused while it loaded, the page was told
// "pause", and the track stopped as it began. so for a while after each
// command nothing is reported, and after that a change has to hold for two
// reports in a row before it counts as the lock screen's
const QUIET_MS = 1500
let quiet_until = 0
let held = 0
const hush = () => {
    quiet_until = Date.now() + QUIET_MS
    held = 0
}
/*
 * The playlist as its last report had it. Every property of an expo-audio
 * playlist read from here is a blocking hop onto the app's main thread
 * (runBlocking on its queue), and they were read on every report, four times
 * a second, and again for every poll the page made. With the main thread
 * busy - the webview drawing, the lock screen's session being rebuilt - each
 * read held this thread, and with it every answer to the page: presses of
 * next went unanswered and then landed all at once. So the reports, which
 * carry the whole status, are kept, and nothing is read back.
 */
let snap = { index: 0, count: 0, time: 0, duration: 0, playing: false }

let on_remote: (cmd: string, arg: number) => void = () => {}
let on_track: (path: string) => void = () => {}

export function listen_remote(callback: (cmd: string, arg: number) => void, track: (path: string) => void) {
    on_remote = callback
    on_track = track
}

const LOCK_SCREEN = { showNextTrack: true, showPreviousTrack: true, showSeekForward: false, showSeekBackward: false }

async function the_voice() {
    if (voice) return voice

    await setAudioModeAsync({ shouldPlayInBackground: true, interruptionMode: 'doNotMix', playsInSilentMode: true })

    voice = createAudioPlaylist({ sources: [], updateInterval: 500, loop: 'none' })
    voice.volume = await load_volume()

    voice.addListener('playlistStatusUpdate', (status: AudioPlaylistStatus) => {
        snap = {
            index: status.currentIndex,
            count: status.trackCount,
            time: status.currentTime,
            duration: status.duration,
            playing: status.playing,
        }
        moved()

        // the end of the last track there is: not a pause from outside - the
        // page's poll takes it from here
        // only a report of this list as it is, and never one in the moment
        // after a command: a late report of the track the page has just moved
        // off read as this one having ended, and the page skipped it
        const ended =
            !status.playing &&
            Date.now() >= quiet_until &&
            status.trackCount === paths.length &&
            paths[status.currentIndex] === up &&
            status.currentIndex >= paths.length - 1 &&
            status.duration > 0 &&
            status.currentTime >= status.duration - 0.5
        if (ended) return void (finished = true)

        if (!status.isLoaded || status.isBuffering || finished || Date.now() < quiet_until || status.playing === wanted_playing) {
            held = 0
            return
        }

        if (++held < 2) return

        held = 0
        wanted_playing = status.playing
        on_remote(status.playing ? 'play' : 'pause', 0)
    })

    return voice
}

/*
 * Whether the playlist has gone to another track on its own. Told by path.
 * A report is only believed when it counts as many items as this side holds:
 * reports come over after the fact, and one raised in the middle of a
 * rearrangement (set_up_next taking items out and putting others in, play
 * clearing the list) names an index into a list that is gone. Up to the item
 * playing, the old list and the new agree, so a stale report of those is
 * still right.
 */
function moved() {
    if (!voice || snap.count !== paths.length) return
    const path = paths[snap.index]
    if (!path || path === up) return

    up = path
    finished = false
    wanted_playing = true
    void show(path)
    on_track(path)
}

/*
 * The lock screen wants a picture it can open. With modules/media the cover
 * is already a file, cut small; a data url (a build without it) goes to one
 * file per track, written once - this wrote a new file for every track that
 * came up, and the cache grew by a cover a song for as long as the app ran.
 */
async function artwork_of(path: string) {
    const data = await small_cover(path)
    if (data.startsWith('file:')) return data

    const match = /^data:image\/(\w+);base64,(.*)$/.exec(data)
    const entry = entry_of(path)
    if (!match || !entry) return undefined

    try {
        const file = new File(Paths.cache, `art-${entry.id}-${entry.modified}.${match[1] === 'png' ? 'png' : 'jpg'}`)
        if (!file.exists) {
            file.create()
            file.write(match[2], { encoding: 'base64' })
        }
        return file.uri
    } catch {
        return undefined
    }
}

// what the lock screen says about the track that is up
async function show(path: string | undefined) {
    if (!path || !voice) return

    const [title, artist, album] = await metadata(path)
    const about = { title: title || path.replace(/^.*\//, ''), artist, albumTitle: album }
    if (up !== path) return
    voice.updateLockScreenMetadata(about)

    const artworkUrl = await artwork_of(path)
    if (artworkUrl && up === path) voice.updateLockScreenMetadata({ ...about, artworkUrl })
}

const source_of = (path: string) => {
    const entry = entry_of(path)
    return entry ? { uri: entry.uri } : null
}

export async function play(path: string, title: string, artist: string, album: string) {
    const list = await the_voice()
    finished = false
    wanted_playing = true
    hush()

    // the page asked for it, so the move is not reported back to the page
    up = path

    // already up: the playlist got here first, and the page is catching up
    const at = paths.indexOf(path)
    if (at >= 0 && at === snap.index && snap.count === paths.length) {
        list.play()
        return
    }

    // anything else starts the playlist over from it. not a skipTo, even to
    // a track already in it: a jump of the index has crashed the app in
    // media3's session ("Invalid PlayerInfo update", its controller still
    // holding a one-item list) - the page sends what follows right after
    const source = source_of(path)
    if (!source) return

    clearTimeout(pending_next)
    list.clear()
    paths = [path]
    list.add(source)
    list.play()
    snap = { index: 0, count: 1, time: 0, duration: entry_of(path)?.duration ?? 0, playing: true }

    about_now = { title: title || path.replace(/^.*\//, ''), artist, albumTitle: album }
    list.setActiveForLockScreen(true, about_now, LOCK_SCREEN)
    void show(path)
}

/*
 * The lock screen's session, handed the playlist again once a run of edits
 * has settled. Its controller connects while the playlist still holds the
 * one track it was started with, and the additions made during that
 * handshake did not reach it: it kept a one-item list, and the first move
 * past the first item crashed the app. Made active again, it reads the
 * playlist as it is now.
 */
let about_now: { title: string; artist: string; albumTitle: string } = { title: '', artist: '', albumTitle: '' }
let resettle = 0

function settle_lock_screen() {
    clearTimeout(resettle)
    resettle = setTimeout(() => {
        if (!voice || !paths.length) return
        voice.setActiveForLockScreen(true, about_now, LOCK_SCREEN)
        void show(up)
    }, 400) as unknown as number
}

/*
 * The page's order after the track that is playing. Only what follows the
 * playing item is ever touched, and only from where the old order and the
 * new one part: media3's session crashed the app ("Invalid PlayerInfo
 * update") when the items in front of the playing one were taken out and put
 * back, the index shifting under its controller. What came before stays, as
 * the tracks that played - which is what the lock screen's previous walks
 * back through. `previous` is the page's own idea of that, kept for the
 * desktop-shaped call and not needed here.
 */
export async function set_up_next(around: string, _previous: string, next: string[]) {
    // a run of these comes in as the page settles (the track, the queue, the
    // listing each moving it): only the last is worth the playlist's edits,
    // each of which is a hop onto the main thread
    asked_next = [around, next]
    clearTimeout(pending_next)
    pending_next = setTimeout(() => void apply_up_next(), 250) as unknown as number
}

let asked_next: [string, string[]] | null = null
let pending_next = 0

async function apply_up_next() {
    if (!asked_next) return
    const [around, next] = asked_next
    asked_next = null

    const list = await the_voice()
    const at = paths.indexOf(up)
    const current = paths[at]
    // only a list worked out around the track playing here: one from a page
    // that is behind (asleep while this went on) waits for it to catch up
    if (at < 0 || !current || current !== around) return

    const after = next.filter((p) => p !== current && source_of(p))
    const tail = paths.slice(at + 1)

    let same = 0
    while (same < after.length && same < tail.length && after[same] === tail[same]) same++
    if (same === after.length && same === tail.length) return

    // from the end back to where they part, then what the new order adds
    for (let i = paths.length - 1; i > at + same; i--) list.remove(i)
    for (const path of after.slice(same)) list.add(source_of(path)!)
    paths = [...paths.slice(0, at + 1 + same), ...after.slice(same)]
    settle_lock_screen()
}

export async function resume() {
    const list = await the_voice()
    wanted_playing = true
    hush()
    list.play()
}

export async function stop() {
    const list = await the_voice()
    wanted_playing = false
    hush()
    list.pause()
}

export async function seek(position: number) {
    const list = await the_voice()
    finished = false
    hush()
    snap = { ...snap, time: position }
    await list.seekTo(position)
}

// repeat is one track over and over, as on the desktop
export async function set_loop(state: boolean) {
    ;(await the_voice()).loop = state ? 'single' : 'none'
}

// off the last report: no read of the playlist itself (see snap)
export const position = async () => snap.time
export const length = async () => snap.duration || (entry_of(up)?.duration ?? 0)
export const is_finished = async () => finished
export const status = async (): Promise<[number, number, boolean]> => [snap.time, await length(), finished]

export async function set_volume(volume: number) {
    if (voice) voice.volume = volume
    await save('volume.json', volume)
}

export async function load_volume() {
    return load<number>('volume.json', 1)
}

// the queue's own order is the interface's; shuffle only deals a new one
export function shuffle(songs: string[]) {
    const out = [...songs]
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
}
