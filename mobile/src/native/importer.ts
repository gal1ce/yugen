import YtDlp from '../../modules/yt-dlp'
import * as library from './library'
import * as services from './services'
import { download_names } from './ytdlp'

/*
 * A playlist from somewhere else, brought in: its tracks downloaded into the
 * library and gathered under a playlist of the same name, in the same order.
 *
 * YouTube, YouTube Music and SoundCloud lists are read by yt-dlp itself.
 * Spotify has no audio to take, so its list is read off the playlist's public
 * embed page and each track is looked up on YouTube Music by artist and title.
 * Whatever the library already has is linked rather than downloaded again.
 *
 * It runs here, not in the page: the page only starts it and asks how far it
 * has got, so a screen turned off or a page reloaded does not lose it.
 */

type Item = {
    title: string
    artist: string
    // a page yt-dlp can download directly; empty for a track still to be found
    url: string
    id: string
}

export type Job = {
    url: string
    // the playlist it is filling, once there is one
    name: string
    state: 'reading' | 'fetching' | 'done' | 'failed' | 'stopped'
    total: number
    // tracks in the playlist, new or already owned
    landed: number
    // of those, the ones that were already in the library
    owned: number
    missed: number
    // the track being worked on, for the page to show
    current: string
    error: string
    // bumps each time the library has new files, so the page knows to reread it
    fresh: number
}

// a few at a time: each is a yt-dlp run and an ffmpeg conversion
const LANES = 2
// a mix or a channel's uploads can run to thousands
const MOST = 500

let job: Job | null = null
let stopping = false

const fold = (text: string) =>
    text
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLocaleLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '')

// a title without what a channel hangs on it: (Official Video), [Lyrics], - Remastered 2011
const base_title = (title: string) =>
    title
        .replace(/\s*[([][^)\]]*[)\]]/g, '')
        .replace(/\s+-\s+.*(remaster|version|edit|mix|live|mono|stereo).*$/i, '')
        .trim()

// "Artist - Title (Official Video)" is how a music video is usually named
function split_title(title: string, uploader: string) {
    const channel = uploader.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim()
    const parts = title.split(/\s+[-–—]\s+/)
    if (parts.length >= 2) {
        const rest = parts.slice(1).join(' - ')
        // "Song (Official Video) - Artist", the other way round, when the channel says so
        if (channel && !fold(parts[0]).includes(fold(channel)) && fold(rest).startsWith(fold(channel))) return { artist: rest, title: parts[0] }
        return { artist: parts[0], title: rest }
    }
    return { artist: channel, title }
}

const key_of = (artist: string, title: string) => `${fold(artist.split(/,|&| feat\.? | ft\.? | x /i)[0] ?? '')}|${fold(base_title(title))}`

export type Source = 'spotify' | 'youtube' | 'soundcloud'

export function source_of(url: string): Source | null {
    const text = url.trim()
    if (/^spotify:(playlist|album|track):/.test(text) || /^https?:\/\/open\.spotify\.com\//.test(text)) return 'spotify'
    if (/^https?:\/\/([a-z0-9-]+\.)?(youtube\.com|youtu\.be)\//i.test(text)) return 'youtube'
    if (/^https?:\/\/([a-z0-9-]+\.)?soundcloud\.(com|app\.goo\.gl)\//i.test(text) || /^https?:\/\/on\.soundcloud\.com\//i.test(text)) return 'soundcloud'
    return null
}

// spotify's public embed carries the list as json, without an account or a key
async function read_spotify(url: string): Promise<{ name: string; items: Item[] }> {
    const found = url.match(/(playlist|album|track)[/:]([A-Za-z0-9]{10,})/)
    if (!found) throw new Error('That Spotify link has no playlist in it')

    const response = await fetch(`https://open.spotify.com/embed/${found[1]}/${found[2]}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36' },
    })
    if (!response.ok) throw new Error(`Spotify answered ${response.status}`)

    const html = await response.text()
    const json = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/)?.[1]
    if (!json) throw new Error('Spotify did not send the list')

    type Entity = { name?: string; title?: string; subtitle?: string; trackList?: { title: string; subtitle: string }[] }
    const entity: Entity | undefined = JSON.parse(json)?.props?.pageProps?.state?.data?.entity
    if (!entity) throw new Error('Spotify did not send the list')

    const list = entity.trackList?.length ? entity.trackList : [{ title: entity.title ?? entity.name ?? '', subtitle: entity.subtitle ?? '' }]
    return {
        name: entity.name || entity.title || 'Spotify',
        items: list
            .filter((track) => track.title)
            .map((track) => ({ title: track.title, artist: track.subtitle.split(/,\s*/)[0].replace(/ /g, ' ').trim(), url: '', id: '' })),
    }
}

const SEP = '␟'

async function read_ytdlp(url: string): Promise<{ name: string; items: Item[] }> {
    const lines = await YtDlp.lines([
        url,
        '--flat-playlist',
        '--yes-playlist',
        '--no-warnings',
        '--playlist-items',
        `1:${MOST}`,
        '--print',
        ['%(playlist_title|)s', '%(id)s', '%(url|)s', '%(title|)s', '%(artist,creator,uploader,channel|)s'].join(SEP),
    ])

    let name = ''
    const items: Item[] = []
    for (const line of lines) {
        const [playlist, id, page, title, uploader] = line.split(SEP)
        if (!id || title === '[Private video]' || title === '[Deleted video]') continue
        name ||= playlist
        const named = split_title(title ?? '', uploader ?? '')
        items.push({ title: named.title, artist: named.artist, url: page?.startsWith('http') ? page : `https://www.youtube.com/watch?v=${id}`, id })
    }
    if (!items.length) throw new Error('Nothing could be read from that link')
    return { name: name || 'Imported', items }
}

// a track found on youtube music by artist and title: its songs are the
// official audio, where a plain search leans to the video
async function find(item: Item): Promise<Item | null> {
    const query = `${item.artist} ${item.title}`.trim()
    const ask = (target: string) =>
        YtDlp.lines([target, '--flat-playlist', '--no-warnings', '--playlist-items', '1', '--print', 'id'])
            .then((lines) => lines.find((line) => /^[\w-]{11}$/.test(line)) ?? '')
            .catch(() => '')

    const id = (await ask(`https://music.youtube.com/search?q=${encodeURIComponent(query)}#songs`)) || (await ask(`ytsearch1:${query} audio`))
    return id ? { ...item, id, url: `https://www.youtube.com/watch?v=${id}` } : null
}

// what the library already holds, by artist and title and by the video id a
// yt-dlp download leaves in its file name
async function owned() {
    const by_key = new Map<string, string>()
    const by_id = new Map<string, string>()
    const all = await library.all_metadata()
    for (const [name, [title, artist]] of Object.entries(all)) {
        const id = name.match(/\[([\w-]{6,})\]\.\w+$/)?.[1]
        if (id) by_id.set(id, name)
        const bare = name.replace(/\s*\[[\w-]{6,}\]/, '').replace(/\.\w+$/, '')
        const named = title ? { title, artist } : split_title(bare, artist)
        if (named.artist) by_key.set(key_of(named.artist, named.title), name)
    }
    return { by_key, by_id }
}

async function unique_name(wanted: string) {
    const taken = new Set(await services.playlists())
    const base = wanted.trim() || 'Imported'
    let name = base
    for (let n = 2; taken.has(name); n++) name = `${base} (${n})`
    return name
}

async function run(url: string, source: Source) {
    const current = job!
    try {
        const { name, items } = source === 'spotify' ? await read_spotify(url) : await read_ytdlp(url)
        if (stopping) return void (current.state = 'stopped')

        current.name = await unique_name(name)
        current.total = items.length
        current.state = 'fetching'
        await services.create_playlist(current.name)

        const { by_key, by_id } = await owned()
        // each track's place in the list, so the playlist keeps the source's
        // order however the downloads finish
        const slots: string[] = new Array(items.length).fill('')
        const write = () => services.set_playlist_songs(current.name, [...new Set(slots.filter(Boolean))])

        let next = 0
        const lane = async () => {
            while (!stopping && next < items.length) {
                const at = next++
                let item: Item | null = items[at]
                current.current = item.artist ? `${item.artist} – ${item.title}` : item.title

                let have = (item.id && by_id.get(item.id)) || (item.artist ? by_key.get(key_of(item.artist, item.title)) : undefined)
                if (!have) {
                    if (!item.url) item = await find(item)
                    if (item?.id) have = by_id.get(item.id)
                    if (!have && item && !stopping) {
                        const made = await download_names(item.url)
                        if (made.length) {
                            await library.scan()
                            current.fresh++
                            // the name the library gave it, which is the file's
                            // unless another folder already had that one
                            have = library.find_named(made[0]) ?? (item.id ? library.find_named(`[${item.id}]`) : undefined)
                        }
                    }
                } else current.owned++

                if (have) {
                    slots[at] = have
                    if (item?.id) by_id.set(item.id, have)
                    current.landed++
                    await write()
                } else current.missed++
            }
        }

        await Promise.all(Array.from({ length: Math.min(LANES, items.length) }, lane))
        current.current = ''
        current.state = stopping ? 'stopped' : 'done'
    } catch (e) {
        current.state = 'failed'
        current.error = e instanceof Error ? e.message : String(e)
    }
}

// '' once it has started, or why it could not
export function start(url: string) {
    if (job && (job.state === 'reading' || job.state === 'fetching')) return 'An import is already running'
    const source = source_of(url)
    if (!source) return 'Paste a link to a Spotify, YouTube Music, YouTube or SoundCloud playlist'

    stopping = false
    job = { url: url.trim(), name: '', state: 'reading', total: 0, landed: 0, owned: 0, missed: 0, current: '', error: '', fresh: 0 }
    void run(job.url, source)
    return ''
}

export const status = () => job

export function stop() {
    if (job && (job.state === 'reading' || job.state === 'fetching')) stopping = true
}

// a finished one is put away once the page has shown it
export function clear() {
    if (job && job.state !== 'reading' && job.state !== 'fetching') job = null
}
