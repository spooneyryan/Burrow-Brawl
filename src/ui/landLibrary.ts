// THE SHELF OF SAVED LANDS: named painted lands, kept between visits.
//
// Built on GameBase's documents (@ccllc/arcade/core): `defineFormat` owns the
// file (its envelope, the check that the land in it is one, download and
// import), `defineLibrary` owns the shelf of named entries, and the painter
// edits through a `createDocumentSession` over both, so Save writes by id,
// renaming never forks, Duplicate names a "(copy)" and Delete can be undone.
//
//   burrow-brawl.lands.v1   the shelf, in IndexedDB database "burrow-brawl"
//
// IndexedDB rather than localStorage because a land is up to 600 KB of text
// and the whole origin gets about 5 MB of localStorage, which the settings
// (src/ui/store.ts) already share. The IndexedDB store is synchronous over a
// Map and loads once: everything here waits on `ready` before it reads.
//
// There is no draft key: the painter is a dialog that already asks before
// throwing work away, and a 600 KB draft written behind every stroke would
// cost more than it saves.
//
// A land on the shelf is the same `encodeLand` text a match plays on and
// sends online; nothing here changes how the chosen land reaches a match.

import {
  DocumentError,
  createDocumentSession,
  createIndexedDbStorage,
  defineFormat,
  defineLibrary,
  type DocumentFormat,
  type DocumentSession,
  type Library,
  type LibraryEntry,
} from '@ccllc/arcade/core'
import { MAX_LAND_TEXT, WORLD_H, WORLD_W, decodeLand, encodeLand } from '../sim/index.js'

export const LANDS_KEY = 'burrow-brawl.lands.v1'
export const LANDS_DATABASE = 'burrow-brawl'
export const LAND_FORMAT = 'burrow-brawl-land'
/** Most lands kept. The library would drop the oldest past it; the painter refuses instead. */
export const SHELF_LIMIT = 40
export const MAX_LAND_NAME = 40
export const UNTITLED_LAND = 'Untitled land'

/** A saved land: a name and the encodeLand text, in GameBase's document envelope. */
export interface LandDocument {
  format: string
  version: number
  savedAt: string
  name: string
  land: string
}

export type LandEntry = LibraryEntry & { document: LandDocument }

export function cleanLandName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_LAND_NAME).trim() : ''
  return name || UNTITLED_LAND
}

function sanitize(raw: Record<string, unknown>): Omit<LandDocument, 'format' | 'version' | 'savedAt'> {
  const land = raw['land']
  if (typeof land !== 'string' || land.length === 0) {
    throw new DocumentError('There is no land in this file.', 'invalid')
  }
  if (land.length > MAX_LAND_TEXT) {
    throw new DocumentError('The land in this file is too detailed for Burrow Brawl to play on.', 'too-large')
  }
  // The whole check, not a glance at the prefix: decodeLand is what a match
  // will run on the text, so a land that gets onto the shelf will play.
  if (!decodeLand(land)) {
    throw new DocumentError('The land in this file is damaged and cannot be read.', 'corrupt')
  }
  return { name: cleanLandName(raw['name']), land }
}

export interface LandShelf {
  readonly format: DocumentFormat<LandDocument>
  readonly library: Library<LandDocument>
  /** Resolved once IndexedDB has loaded the shelf. */
  readonly ready: Promise<void>
  /** False when the browser will not keep the shelf past this tab. */
  readonly persistent: boolean
  /** Newest first, documents included. Call after `ready`. */
  entries(): LandEntry[]
  /** Another entry (not `exceptId`) already has this name, case aside. */
  nameTaken(name: string, exceptId?: string | null): boolean
  /** The shelf holds SHELF_LIMIT lands: a new one would push the oldest off. */
  full(): boolean
  /** Say a change happened, so open views of the shelf redraw. */
  changed(): void
  subscribe(listener: () => void): () => void
}

let shelf: LandShelf | null = null

/** The one shelf, made on first use. */
export function landShelf(): LandShelf {
  if (shelf) return shelf
  const listeners = new Set<() => void>()
  const format = defineFormat<LandDocument>({
    format: LAND_FORMAT,
    version: 1,
    sanitize,
    extension: 'land.json',
    // Share links are not offered; the cap would only govern them.
    maxBytes: MAX_LAND_TEXT + 4096,
  })
  const storage = createIndexedDbStorage({ database: LANDS_DATABASE })
  const library = defineLibrary<LandDocument>({ format, key: LANDS_KEY, limit: SHELF_LIMIT + 1, storage })
  const ready = library.ready.catch(() => undefined)
  const entries = (): LandEntry[] => library.entries()
  shelf = {
    format,
    library,
    ready,
    get persistent() {
      return storage.persistent && library.available
    },
    entries,
    nameTaken(name, exceptId = null) {
      const wanted = cleanLandName(name).toLowerCase()
      return library.list().some((entry) => entry.id !== exceptId && entry.name.trim().toLowerCase() === wanted)
    },
    full() {
      return library.list().length >= SHELF_LIMIT
    },
    changed() {
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return shelf
}

/** A session for the painter: the open land, its name, and the shelf's verbs. */
export function createLandSession(name: string, land: Uint8Array): DocumentSession<LandDocument> {
  const { format, library } = landShelf()
  return createDocumentSession<LandDocument>({
    format,
    library,
    initial: format.create({ name: cleanLandName(name), land: encodeLand(land) }),
    blank: () => format.create({ name: UNTITLED_LAND, land: encodeLand(new Uint8Array(WORLD_W * WORLD_H)) }),
  })
}

/** A sentence for the player about a document that was refused. */
export function landErrorText(error: unknown): string {
  if (error instanceof DocumentError) {
    switch (error.reason) {
      case 'foreign':
        return 'That file is not a Burrow Brawl land: it belongs to something else.'
      case 'future':
        return 'That land was saved by a newer version of Burrow Brawl. Update the game to open it.'
      case 'empty':
        return 'That file is empty.'
      case 'corrupt':
        // The format's own words for a file that is not JSON at all.
        return error.cause instanceof SyntaxError ? 'That file is not a Burrow Brawl land.' : error.message
      default:
        return error.message
    }
  }
  return 'Something went wrong with the saved lands. Try again.'
}

/** "today 14:05", "12 Dec", "12 Dec 2025": when a land was saved, briefly. */
export function savedAtText(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const now = new Date()
  if (at.toDateString() === now.toDateString()) {
    return `today ${at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
  }
  const sameYear = at.getFullYear() === now.getFullYear()
  return at.toLocaleDateString(undefined, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
}
