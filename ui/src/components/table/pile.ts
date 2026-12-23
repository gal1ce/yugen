import { fold } from '../../lib/names'
import { memo_last } from '../../lib/store'
import { album_of, artist_of, title_of } from '../../state/library'

/*
 * The table's records, worked out of the library: which songs share a sleeve,
 * where a sleeve lies, and the grain of the wood under them.
 */
export type Sleeve = { key: string; cover?: string; songs: string[] }

// two tracks with the same picture in their tags are one record. the pictures
// are long base64 texts, so they are told apart by their length and two slices
// rather than read whole
const signature = (cover: string) => {
    const half = cover.length >> 1
    return `${cover.length}:${cover.slice(half, half + 64)}:${cover.slice(-64)}`
}

/*
 * A listing as records, in the listing's order. With no picture the album tag
 * says what belongs together, and with no album a track is a record of its own.
 * The key is a song's name, held to the same one whatever the listing is sorted
 * by, so a sleeve slides to its new place instead of being dealt again.
 */
export const records_of = memo_last((listed: string[], meta: Record<string, string[]>, covers: Record<string, string>): Sleeve[] => {
    const found = new Map<string, Sleeve>()

    for (const name of listed) {
        const cover = covers[name]
        const album = meta[name]?.[2]
        const id = cover ? signature(cover) : album ? `album:${album}` : `song:${name}`
        const record = found.get(id)

        if (!record) found.set(id, { key: name, cover, songs: [name] })
        else {
            record.songs.push(name)
            if (name < record.key) record.key = name
        }
    }

    return [...found.values()]
})

// what the search field picks out of the whole library
export const matches_of = memo_last((songs: string[], meta: Record<string, string[]>, query: string) => {
    // the tags are read through the store; they are here to say when to look again
    void meta

    const wanted = fold(query)
    if (!wanted) return []

    return songs.filter((name) => fold(`${title_of(name)} ${artist_of(name)} ${album_of(name)}`).includes(wanted))
})

/*
 * Where the hand left them: the middle of each sleeve as a share of the
 * window, its size as a share of the window's height, how far it is turned.
 * In the order they are filled, so three records are spread over the table
 * rather than heaped in a corner. The last lies half under the one playing.
 */
export const SPOTS: [x: number, y: number, size: number, turn: number][] = [
    [0.09, 0.42, 0.33, 4],
    [0.845, 0.36, 0.26, -5],
    [0.225, 0.31, 0.25, -13],
    [0.645, 0.05, 0.25, -6],
    [0.215, 0.05, 0.27, 5],
    [0.955, 0.41, 0.31, 5],
    [0.23, 0.6, 0.29, 9],
    [0.79, 0.09, 0.31, 7],
    [0.36, 0.04, 0.24, -4],
    [0.77, 0.66, 0.28, 8],
    [0.075, 0.13, 0.3, -8],
    [0.505, 0, 0.26, 9],
    [0.935, 0.13, 0.28, -11],
    [0.05, 0.655, 0.28, -6],
    [0.9, 0.67, 0.33, -9],
    [0.4, 0.75, 0.26, 6],
    [0.62, 0.74, 0.25, -12],
    [0.72, 0.42, 0.27, -7],
]

/*
 * The wood: streaks down the table, fine across and long along the grain. Drawn
 * once into a small picture that repeats, rather than by an svg filter, which
 * would be worked out again every time the window is painted.
 */
let wood = ''

export function grain() {
    if (wood) return wood

    const width = 512
    const height = 256
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const pen = canvas.getContext('2d')
    if (!pen) return ''

    const picture = pen.createImageData(width, height)
    // each streak is a pair of tones it drifts between on the way down, and
    // the drift comes back to where it began so the picture meets itself
    const tones = Array.from({ length: width }, () => [Math.random(), Math.random(), Math.random() * Math.PI * 2])

    for (let x = 0; x < width; x++) {
        const [from, to, phase] = tones[x]
        for (let y = 0; y < height; y++) {
            const drift = 0.5 + 0.5 * Math.sin((y / height) * Math.PI * 2 + phase)
            const tone = from + (to - from) * drift - 0.5
            const at = (y * width + x) * 4
            const shade = tone > 0 ? 255 : 0
            picture.data[at] = picture.data[at + 1] = picture.data[at + 2] = shade
            picture.data[at + 3] = Math.abs(tone) * (shade ? 26 : 70)
        }
    }

    pen.putImageData(picture, 0, 0)
    wood = `url(${canvas.toDataURL()})`
    return wood
}
