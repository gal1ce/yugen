import { File, FileMode } from 'expo-file-system'
import { Asset, AssetField, MediaType, Query, requestPermissionsAsync } from 'expo-media-library'
import Media from '../../modules/media'
import { read_tags, tag_size, type Tags } from './id3'
import { read_mp4_tags } from './mp4'
import { load, update } from './store'

// what a phone's music comes as: the desktop's mp3s, and the m4a most other
// downloaders make. a voice note is audio too, but not music
const MUSIC = /\.(mp3|m4a)$/i
const VOICE = /^(AUD|PTT)-\d/

/*
 * The library is every music file the phone's media store knows about. The
 * interface names a track by its file name under a folder (dir + name, as on
 * the desktop), so the folder here is a made-up root and the name is the
 * file's own - made unique when two folders hold the same one.
 */
export const ROOT = 'media://'

type Entry = { id: string; uri: string; duration: number; added: number; modified: number }

const tracks = new Map<string, Entry>()
const tags = new Map<string, Tags>()

export const name_of = (path: string) => (path.startsWith(ROOT) ? path.slice(ROOT.length) : path.slice(path.lastIndexOf('/') + 1))
export const entry_of = (path: string) => tracks.get(name_of(path))

// the library's name for a file the media store calls `file`, or the newest
// one with `file` in its name
export function find_named(file: string) {
    if (tracks.has(file)) return file
    let best: string | undefined
    for (const [name, entry] of tracks) if (name.includes(file) && (!best || entry.added >= tracks.get(best)!.added)) best = name
    return best
}

// a name of the library's own for each file: the file's, made unique when two
// folders hold the same one
function name_for(filename: string) {
    let name = filename
    for (let n = 2; tracks.has(name); n++) name = filename.replace(MUSIC, ` (${n})$&`)
    return name
}

export async function scan(): Promise<string[]> {
    const permission = await requestPermissionsAsync(false, ['audio'])
    if (!permission.granted) return []

    // the media store read once, tags and all (modules/media)
    if (Media) {
        const found = await Media.scan()
        tracks.clear()
        tags.clear()

        // the oldest first, so a name the same as another's is given to the newer file
        found.sort((a, b) => a.added - b.added)
        for (const track of found) {
            if (!MUSIC.test(track.name) || VOICE.test(track.name)) continue
            const name = name_for(track.name)

            tracks.set(name, { id: track.id, uri: track.uri, duration: Math.round(track.duration / 1000), added: track.added, modified: track.modified })
            // the store puts the file's name in where a file has no title of its own:
            // left empty, so the page cleans the name up the way it does on the desktop
            const title = track.title === track.name.replace(/\.[^.]+$/, '') ? '' : track.title
            tags.set(name, { title, artist: track.artist, album: track.album, cover: '' })
        }

        void Media.prune([...tracks.values()].map((entry) => `${entry.id}-${entry.modified}`)).catch(() => 0)
        return [...tracks.keys()]
    }

    const assets = await new Query().eq(AssetField.MEDIA_TYPE, MediaType.AUDIO).exe()
    const infos = await Promise.all(assets.map((asset) => asset.getInfo().catch(() => null)))

    tracks.clear()
    for (const info of infos) {
        if (!info || !MUSIC.test(info.filename) || VOICE.test(info.filename)) continue

        tracks.set(name_for(info.filename), {
            id: info.id,
            uri: info.uri,
            // the media store counts in milliseconds
            duration: Math.round((info.duration ?? 0) / 1000),
            added: Math.round((info.creationTime ?? info.modificationTime ?? 0) / 1000),
            modified: Math.round((info.modificationTime ?? 0) / 1000),
        })
    }

    return [...tracks.keys()]
}

// every track's [title, artist, album, seconds, added], by name, in one answer
export async function all_metadata(): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {}
    for (const name of tracks.keys()) out[name] = await metadata(name)
    return out
}

// the tag only, read off the head of the file: the audio after it never moves
async function tags_of(name: string): Promise<Tags> {
    const known = tags.get(name)
    if (known) return known

    const entry = tracks.get(name)
    let read: Tags = { title: '', artist: '', album: '', cover: '' }

    if (entry) {
        try {
            const handle = new File(entry.uri).open(FileMode.ReadOnly)
            try {
                if (/\.m4a$/i.test(name)) {
                    read = await read_mp4_tags(handle)
                    tags.set(name, read)
                    return read
                }

                const head = await handle.readBytes(10)
                const size = tag_size(head)
                if (size) {
                    const rest = await handle.readBytes(size - 10)
                    const whole = new Uint8Array(size)
                    whole.set(head)
                    whole.set(rest, 10)
                    read = read_tags(whole)
                }
            } finally {
                handle.close()
            }
        } catch (e) {
            console.warn(`could not read the tags of ${name}`, e)
        }
    }

    tags.set(name, read)
    return read
}

// [title, artist, album, seconds, added] - SoundManager::get_metadata's shape
export async function metadata(path: string): Promise<string[]> {
    const name = name_of(path)
    const entry = tracks.get(name)
    if (!entry) return []

    const read = await tags_of(name)
    return [read.title, read.artist, read.album, String(entry.duration), String(entry.added)]
}

/*
 * A cover picked in the app beats the one in the file (update_track_cover).
 * With modules/media both are files, cut to the sizes the page draws, and
 * what goes over is their url; a picture picked before that was kept as a
 * data url and is cut the first time it is asked for.
 */
let own_covers: Promise<Record<string, string>> | null = null
const owns = () => (own_covers ??= load<Record<string, string>>('track_covers.json', {}))

// whether a picture kept as a file is still there: the ones picked before
// they were kept with the app's files were in its cache, which the system
// empties when it wants the space - and a cover pointing at nothing drew nothing
const still_there = (url: string) => {
    try {
        return new File(url).exists
    } catch {
        return true
    }
}

async function own_cover(name: string): Promise<string> {
    const own = (await owns())[name]
    if (own?.startsWith('file:') && !still_there(own)) return ''
    if (!own || !Media || !own.startsWith('data:')) return own ?? ''

    const url = await Media.cut(own.slice(own.indexOf(',') + 1), `own${Date.now().toString(36)}`).catch(() => '')
    if (!url) return own
    await update<Record<string, string>>('track_covers.json', {}, (covers) => {
        covers[name] = url
    })
    own_covers = null
    return url
}

export async function cover(path: string): Promise<string> {
    const name = name_of(path)
    const own = await own_cover(name)
    if (own) return own

    const entry = tracks.get(name)
    if (Media && entry) return (await Media.covers([[entry.id, String(entry.modified)]]))[0] ?? ''

    return (await tags_of(name)).cover
}

// many at once: one trip to the module for the lot
export async function covers(paths: string[]): Promise<string[]> {
    if (!Media) return Promise.all(paths.map((path) => cover(path).catch(() => '')))

    const names = paths.map(name_of)
    const own = await Promise.all(names.map((name) => own_cover(name).catch(() => '')))
    const asked = names.map((name) => tracks.get(name)).map((entry): [string, string] => (entry ? [entry.id, String(entry.modified)] : ['', '0']))
    const cut = await Media.covers(asked).catch(() => asked.map(() => ''))

    return names.map((_, i) => own[i] || cut[i] || '')
}

// the smallest cut of a cover, for the lock screen: a file it can open as it is
export async function small_cover(path: string): Promise<string> {
    const url = await cover(path).catch(() => '')
    return /-lg\.jpg$/.test(url) ? url.replace(/-lg\.jpg$/, '-md.jpg') : url
}

export async function set_cover(path: string, base64_img: string) {
    const url = Media ? await Media.cut(base64_img, `own${Date.now().toString(36)}`).catch(() => '') : ''
    await update<Record<string, string>>('track_covers.json', {}, (covers) => {
        covers[name_of(path)] = url || `data:image/jpeg;base64,${base64_img}`
    })
    own_covers = null
    return true
}

// custom_titles.json: full path -> title, as on the desktop
export async function set_title(path: string, title: string) {
    await update<Record<string, string>>('custom_titles.json', {}, (titles) => {
        if (title) titles[path] = title
        else delete titles[path]
    })
    return true
}

export async function titles() {
    return JSON.stringify(await load<Record<string, string>>('custom_titles.json', {}))
}

export async function remove(path: string) {
    const entry = entry_of(path)
    if (!entry) return
    // the system asks the listener before a file it did not make goes. an
    // asset is named by its content:// uri on android - given the media
    // store's bare number (entry.id) it named nothing, and no song could go
    await new Asset(entry.uri).delete()
    tracks.delete(name_of(path))
}
