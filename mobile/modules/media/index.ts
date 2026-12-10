import { requireOptionalNativeModule } from 'expo'

export type Track = {
    id: string
    name: string
    uri: string
    // milliseconds
    duration: number
    // seconds since the epoch
    added: number
    modified: number
    title: string
    artist: string
    album: string
    size: number
}

type YugenMedia = {
    // every audio file the media store knows about, tags and all
    scan(): Promise<Track[]>
    // [id, modified] in, the largest cut's file:// url out ('' for no picture)
    covers(items: [string, string][]): Promise<string[]>
    // a picture of the listener's (bare base64), cut under its own key and
    // kept with the app's files rather than its cache
    cut(base64: string, key: string): Promise<string>
    // drop the cuts of every key not listed; how many files went
    prune(keep: string[]): Promise<number>
}

// optional, so a build from before the module still opens (src/native/library
// falls back to reading the tags itself)
export default requireOptionalNativeModule<YugenMedia>('YugenMedia')
