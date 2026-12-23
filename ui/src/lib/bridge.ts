/*
 * The other side of the window. main.cpp exposes these through saucer, and
 * nothing in the ui talks to the backend any other way.
 */
// the functions main.cpp exposes through saucer
export type Bridge = {
    fetch_songs(path: string): Promise<string[]>
    get_metadata(path: string): Promise<string[]>
    get_cover(path: string): Promise<string>
    // a cover the user picked in place of the one in the file's tags. it is kept
    // beside the library rather than written into the file, and get_cover answers
    // with it once it is set - so nothing that draws a cover has to know which
    // of the two it is looking at
    update_track_cover(path: string, base64_img: string): Promise<boolean>
    // a title of the listener's own for a track, by full path (custom_titles.json);
    // empty takes it away. get_track_titles is all of them as json text
    set_track_title(path: string, title: string): Promise<boolean>
    get_track_titles(): Promise<string>
    get_lyrics(title: string, artist: string): Promise<string>
    set_activity(state: boolean): Promise<void>
    get_activity(): Promise<boolean>
    // a phone's: put the app away, as back on its first screen does
    leave?(): Promise<void>
    play_music(path: string, title: string, artist: string, album: string): Promise<void>
    get_position(): Promise<number>
    get_length(): Promise<number>
    stop(): Promise<void>
    resume(): Promise<void>
    toggle_loop(state: boolean): Promise<void>
    search_yt(query: string, count: number): Promise<string[]>
    search_sc(query: string, count: number): Promise<string[]>
    download_yt(id: string, path: string): Promise<string>
    download_sc(url: string, path: string): Promise<string>
    shuffle(songs: string[]): Promise<string[]>
    next(): Promise<string>
    prev(): Promise<string>
    is_finished(): Promise<boolean>
    seek(position: number): Promise<void>
    delete_song(path: string): Promise<void>
    get_liked_songs(): Promise<string[]>
    like_song(name: string): Promise<void>
    unlike_song(name: string): Promise<void>
    get_playlists(): Promise<string[]>
    get_playlist(playlist: string): Promise<string[]>
    // a playlist's own sleeve, as raw base64 the same way a track's cover comes
    // over. a playlist that has never been given one answers with nothing.
    get_playlist_cover(playlist: string): Promise<string>
    set_playlist_cover(playlist: string, base64_pic: string): Promise<boolean>
    create_playlist(playlist: string): Promise<boolean>
    // how many playlists exist, which is what a new one is named after
    get_playlist_count(): Promise<number>
    delete_playlist(playlist: string): Promise<boolean>
    rename_playlist(playlist: string, renamed: string): Promise<boolean>
    add_to_playlist(playlist: string, name: string): Promise<boolean>
    remove_from_playlist(playlist: string, name: string): Promise<boolean>
    set_volume(volume: number) : Promise<void>
    load_volume() : Promise<number>
    // settings.json, a flat string map. get_all_keybinds() hands the whole file
    // over as json text, not only the shortcut rows, so it is read by prefix
    set_keybind(key: string, value: string): Promise<boolean>
    remove_keybind(key: string): Promise<boolean>
    get_keybind(key: string): Promise<string>
    get_all_keybinds(): Promise<string>
    get_music_dir(): Promise<string>
    mpris_track(
        title: string,
        artist: string,
        album: string,
        path: string,
        cover: string,
    ): Promise<void>
    mpris_state(
        playing: boolean,
        position: number,
        length: number,
        volume: number,
        can_next: boolean,
        can_prev: boolean,
        loop: boolean,
        shuffle: boolean,
    ): Promise<void>
    mpris_seeked(position: number): Promise<void>
    get_username(): Promise<string>
    get_profile_picture(): Promise<string>
    get_biography(): Promise<string>
    set_username(username: string): Promise<boolean>
    set_profile_picture(img: string): Promise<boolean>
    set_biography(bio: string): Promise<boolean>
    get_favorite_songs(): Promise<FavoriteTrack[]>
    add_favorite_song(track: FavoriteTrack): Promise<boolean>
    remove_from_favorites(file_path: string): Promise<boolean>
    // one track in, the tracks last.fm puts next to it out - as json text
    // rather than an array, see as_similar. the path is read off disk to know
    // what is being asked about, the limit is per track, and an answer of ''
    // means the far side had no api key to ask with.
    get_similar(file_path: string, limit: number): Promise<string>
    // everything last.fm carries on one track's page, as the json text it
    // answered with. two things read it: the shelf, which wants the artwork out
    // of it and nothing else (as_cover, and it arrives placeholder and all - see
    // picture()), and the card in front of the player, which wants the rest.
    get_info(artist: string, track_name: string): Promise<string>
    // a phone's: one of a few last.fm methods (track.getsimilar,
    // artist.getsimilar, artist.gettoptracks, track.getinfo, track.search)
    // asked directly, the key added on the far side. last.fm's answer as json
    // text, '' for none. lets the suggestions ask by the cleaned-up names and
    // fall back to the artist when last.fm has nothing on the track
    lastfm?(method: string, params: Record<string, string>): Promise<string>
    // what is coming out of the speakers right now: the last `count` frames the
    // engine mixed, folded to mono, as floats in -1..1. not exposed yet - see
    // lib/audio.ts for what the ui does with it and why it is optional here
    get_audio_frames?(count: number): Promise<number[]>
    // the same moment as `bands` numbers, already through the fft: each the mean
    // level of its band in dB, bands in equal steps of log frequency from 40 Hz
    // to 14 kHz, tilted 3 dB an octave. preferred over the frames when there
    get_spectrum?(bands: number): Promise<number[]>
    // a phone's own (mobile/src/native/player): what comes before and after
    // `around`, the track the page has playing, in the queue's order, so its
    // playlist can go on with the screen off and the page asleep. the desktop
    // has no such thing
    set_up_next?(around: string, previous: string, next: string[]): Promise<void>
    // a phone's: [position, length, finished] in one round trip instead of three
    get_status?(): Promise<[number, number, boolean]>
    // a phone's: every track's [title, artist, album, seconds, added] at once,
    // by file name, instead of a call per track
    get_library?(): Promise<Record<string, string[]>>
    // a phone's: the covers of many tracks at once, in order. each is a url of
    // a picture already cut to size (see lib/thumbs), or '' for none
    get_covers?(paths: string[]): Promise<string[]>
    // a phone's: a playlist from spotify, youtube (music) or soundcloud,
    // downloaded into the library and gathered under a playlist of its name,
    // in the background. '' once started, or why it could not
    import_playlist?(url: string): Promise<string>
    import_status?(): Promise<ImportJob | null>
    import_stop?(): Promise<void>
    // a finished one put away
    import_clear?(): Promise<void>
    // a phone's too: the page has its library in and drawn, and the opening
    // screen held over it can go
    app_ready?(): Promise<void>
    // the rate those frames were mixed at, asked for once
    get_sample_rate?(): Promise<number>
    // the display's refresh rate, on the Qt build only: see lib/frames.ts
    get_refresh_rate?(): Promise<number>
}

// what get_similar answers with, once the text has been read. the backend
// rebuilds each entry rather than passing last.fm's own on, so the image is
// blank wherever it only had the placeholder - which is most of them, and what
// the second look is for. the closeness is whatever json it was written as.
export type SimilarTrack = {
    name: string
    artist: string
    image: string
    match: string | number
}

// how far a playlist import has got (mobile/src/native/importer)
export type ImportJob = {
    url: string
    name: string
    state: 'reading' | 'fetching' | 'done' | 'failed' | 'stopped'
    total: number
    landed: number
    owned: number
    missed: number
    current: string
    error: string
    fresh: number
}

export type FavoriteTrack = {
    title: string
    artist: string
    album: string
    file_path: string
}

declare global {
    interface Window {
        saucer: { exposed: Bridge }

        // where the backend delivers whatever the desktop asked of the mpris
        // interface - see the mpris block in the component below
        __yugen_mpris?: (cmd: string, arg: number) => void
        // a phone's playlist, telling the page the track it has moved on to
        __yugen_now?: (path: string) => void
    }
}

// saucer injects the bridge on the window at runtime
//
// `exposed` is a proxy that has a function for any name it is asked for, and one
// main.cpp never exposed only rejects once it is called. so what is a phone's
// alone is said here to be missing off a phone: asking `if (bridge().get_covers)`
// is otherwise always yes, and a desktop loses its covers and its clock to it
const PHONE_ONLY = new Set<PropertyKey>([
    'leave',
    'lastfm',
    'set_up_next',
    'get_status',
    'get_library',
    'get_covers',
    'import_playlist',
    'import_status',
    'import_stop',
    'import_clear',
    'app_ready',
] satisfies (keyof Bridge)[])

const on_phone = () => 'ReactNativeWebView' in window

let desktop: { of: Bridge; as: Bridge } | null = null

export const bridge = (): Bridge => {
    const { exposed } = window.saucer
    if (on_phone()) return exposed

    if (desktop?.of !== exposed) {
        // over an empty object, as saucer's own is: nothing is read off it but through here
        desktop = { of: exposed, as: new Proxy({} as Bridge, { get: (_, name) => (PHONE_ONLY.has(name) ? undefined : Reflect.get(exposed, name)) }) }
    }

    return desktop.as
}

// the mpris calls are fire and forget: a missing binding is a backend from
// before the interface existed, and a machine with no session bus is still a
// perfectly good music player. neither is worth breaking a render over.
export const mpris = (call: () => Promise<void>) => {
    try {
        void call().catch(() => {})
    } catch {
        // binding not exposed
    }
}

// the music folder is the backend's to decide, so it is asked for once and kept
// here. every call site appends a file name straight onto it, hence the slash.
let music_path = ''

export async function music_dir() {
    if (!music_path) {
        const path = await bridge().get_music_dir()
        music_path = path.endsWith('/') ? path : `${path}/`
    }

    return music_path
}
