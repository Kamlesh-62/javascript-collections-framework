// The engine behind `HashMap`. The public class holds one engine and delegates to it, so nothing
// here reaches the published types.
//
// The engine picks one store at construction and keeps it (see `map-stores.ts`). Every operation
// turns a `-0` key into `0`, derives the key's probe once, looks up before it writes, and records
// the change: `structural()` when a mapping is added or removed, `replaced()` when a value is
// written.

import { ConcurrentModificationError } from '../../errors/errors'
import type { Collection, Cursor } from '../../interfaces/collection'
import type { MapCollection, MapEntry } from '../../interfaces/map'
import type { SetCollection } from '../../interfaces/set'
import { requireFunction } from '../checks'
import type { HashFunction } from '../equality'
import { apply } from '../intrinsics'
import { LiveCursor, MappedLiveIterator, NativeMapIterator } from '../iteration'
import { deriveKey } from '../key'
import { readPairs } from '../map-input'
import type { SetMakers } from '../set-algebra'
import { AbstractMap } from '../skeletons/abstract-map'
import { MapEntryHandle } from '../views/map-entry'
import { HashMapEntrySet, HashMapKeySet, HashMapValues } from '../views/map-views'
import { type HashEquality, normalise, Operation } from './hash-support'
import { type KeyedMap, type KeyedRecord, type MapStore, MISSING, newMapStore } from './map-stores'

/** A mapping a cursor has reached: its handle and the value it had then. */
type Reached<V> = readonly [unknown, V]

/**
 * A map whose keys are compared with SameValueZero, by derived key, or by an equivalence, kept in
 * insertion order with live iteration.
 *
 * @internal
 */
export class HashMapEngine<K, V> extends AbstractMap<K, V> {
  readonly store: MapStore<K, V>
  private readonly facade: MapCollection<K, V>
  /** How keys are compared. */
  readonly equality: HashEquality<K>
  /** The makers of result sets for the key and entry views, given by the public class. */
  makers: SetMakers | undefined = undefined
  /**
   * The store's native `Map` when no user code runs on a lookup (the default SameValueZero map):
   * reads and writes then call it directly, with no `Operation` and one call where one suffices.
   */
  private readonly native: Map<K, V> | undefined
  /**
   * The store's key function and derived-key `Map` when keys are compared by a `key` option:
   * reads then call the key function and the `Map` directly, with no `Operation`.
   */
  private readonly keyed: KeyedMap<K, V> | undefined

  /**
   * @param facade - The public map, for identity and callbacks.
   * @param equality - How keys are compared.
   * @param store - The storage to use; a new empty one by default.
   */
  constructor(
    facade: MapCollection<K, V>,
    equality: HashEquality<K>,
    store: MapStore<K, V> = newMapStore<K, V>(equality),
  ) {
    super()
    this.facade = facade
    this.equality = equality
    this.store = store
    this.native = store.nativeMap()
    this.keyed = store.keyedMap()
  }

  get owner(): MapCollection<K, V> {
    return this.facade
  }

  get [Symbol.toStringTag](): string {
    return 'HashMap'
  }

  get size(): number {
    return this.store.size
  }

  handles(_where?: string): Iterator<unknown> {
    return this.store.handles()
  }

  keyAt(handle: unknown): K {
    return this.store.keyAt(handle)
  }

  valueAt(handle: unknown): V {
    return this.store.valueAt(handle)
  }

  keyHash(handle: unknown, hash: HashFunction): number {
    return this.store.keyHash(handle, hash)
  }

  /** `<Class>.<method>`, built only when an error names it. */
  errorLabel(method: string): string {
    return this.at(method)
  }

  /** Starts an operation whose errors name `where`. */
  operation(where: string): Operation {
    return new Operation(this.changes, where, 'map')
  }

  find(key: K, where: string): unknown {
    const normalised = normalise(key)
    const native = this.native
    if (native !== undefined) return native.has(normalised) ? normalised : MISSING
    const op = this.operation(where)
    return this.store.find(normalised, this.store.probe(normalised, op), op)
  }

  // ── Hot paths: one native call where one suffices, no Operation on the native store ──

  /**
   * Finds the record of `key` in the keyed store: one call of the key function, its result
   * checked, then one `Map.get`. Throws as an `Operation` would when the key function added or
   * removed mappings; the label is built only then.
   */
  private keyedRecord(
    keyed: KeyedMap<K, V>,
    key: K,
    method: string,
  ): KeyedRecord<K, V> | undefined {
    const changes = this.changes
    const start = changes.structure
    const derived = deriveKey(keyed.key, normalise(key), this, method)
    if (changes.structure !== start) {
      throw new ConcurrentModificationError(
        `${this.at(method)}: the map was changed by a key, equals or hash function`,
      )
    }
    return keyed.map.get(derived)
  }

  override get(key: K): V | undefined {
    const native = this.native
    if (native !== undefined) return native.get(normalise(key))
    const keyed = this.keyed
    if (keyed === undefined) return super.get(key)
    const record = this.keyedRecord(keyed, key, 'get')
    return record === undefined ? undefined : record.value
  }

  override has(key: K): boolean {
    const native = this.native
    if (native !== undefined) return native.has(normalise(key))
    const keyed = this.keyed
    if (keyed === undefined) return super.has(key)
    return this.keyedRecord(keyed, key, 'has') !== undefined
  }

  override getOrDefault<D>(key: K, fallback: D): V | D {
    const native = this.native
    if (native === undefined) {
      const keyed = this.keyed
      if (keyed === undefined) return super.getOrDefault(key, fallback)
      const record = this.keyedRecord(keyed, key, 'getOrDefault')
      return record === undefined ? fallback : record.value
    }
    const normalised = normalise(key)
    const value = native.get(normalised)
    // `undefined` is a stored value or an absent key; only then is a second call needed.
    return value !== undefined || native.has(normalised) ? (value as V) : fallback
  }

  // Iteration of the native store is the native `Map`'s own: live, in insertion order, with no
  // lookup per step.

  override keys(): IterableIterator<K> {
    const native = this.native
    return native === undefined ? super.keys() : new NativeMapIterator(native.keys())
  }

  override values(): IterableIterator<V> {
    const native = this.native
    return native === undefined ? super.values() : new NativeMapIterator(native.values())
  }

  override entries(): IterableIterator<[K, V]> {
    const native = this.native
    return native === undefined ? super.entries() : new NativeMapIterator(native.entries())
  }

  override forEach(
    action: (value: V, key: K, map: MapCollection<K, V>) => void,
    thisArg?: unknown,
  ): void {
    const native = this.native
    if (native === undefined) {
      super.forEach(action, thisArg)
      return
    }
    requireFunction(action, 'HashMap.forEach', 'action')
    const owner = this.facade
    native.forEach((value, key) => {
      apply(action, thisArg, [value, key, owner])
    })
  }

  /** `set`: maps `key` to `value`. One native call: the size tells a new key from an old one. */
  setKey(key: K, value: V, where: string): void {
    const native = this.native
    if (native === undefined) {
      this.setValue(key, value, where)
      return
    }
    const before = native.size
    native.set(normalise(key), value)
    if (native.size !== before) this.changes.structural()
    else this.changes.replaced()
  }

  /** `delete`: removes the mapping of `key`; one native call. */
  deleteKey(key: K, where: string): boolean {
    const native = this.native
    if (native === undefined) return this.removeKey(key, where) !== MISSING
    if (!native.delete(normalise(key))) return false
    this.changes.structural()
    return true
  }

  /** Throws when a callback of `where` added or removed mappings since `start`. */
  private checkCallback(start: number, where: string): void {
    if (this.changes.structure !== start) {
      throw new ConcurrentModificationError(`${where}: the map was changed by the callback`)
    }
  }

  /** Writes `value` to a stored mapping and returns the value it replaced. */
  overwrite(handle: unknown, value: V): V {
    const old = this.store.valueAt(handle)
    this.store.write(handle, value)
    this.changes.replaced()
    return old
  }

  /** Removes a stored mapping and returns its value. */
  removeAt(handle: unknown): V {
    const old = this.store.valueAt(handle)
    this.store.removeHandle(handle)
    this.changes.structural()
    return old
  }

  /** Maps `key` to `value`; returns the previous value, or `MISSING` when the key was absent. */
  setValue(key: K, value: V, where: string): unknown {
    const native = this.native
    if (native !== undefined) {
      // Two native calls: the old value, then the write; the size tells a new key from an old one.
      const normalised = normalise(key)
      const old = native.get(normalised)
      const before = native.size
      native.set(normalised, value)
      if (native.size !== before) {
        this.changes.structural()
        return MISSING
      }
      this.changes.replaced()
      return old
    }
    const op = this.operation(where)
    const normalised = normalise(key)
    const probe = this.store.probe(normalised, op)
    const handle = this.store.find(normalised, probe, op)
    if (handle !== MISSING) return this.overwrite(handle, value)
    this.store.insert(normalised, probe, value)
    this.changes.structural()
    return MISSING
  }

  put(key: K, value: V): V | undefined {
    const old = this.setValue(key, value, 'HashMap.put')
    return old === MISSING ? undefined : (old as V)
  }

  /** Sets every mapping of `entries` after reading and checking them all. */
  putAll(entries: unknown): void {
    const pairs = readPairs<K, V>(entries, 'HashMap.putAll')
    for (const pair of pairs) this.setKey(pair[0], pair[1], 'HashMap.putAll')
  }

  /** Removes the mapping of `key`; returns its value, or `MISSING`. */
  removeKey(key: K, where: string): unknown {
    const native = this.native
    if (native !== undefined) {
      const normalised = normalise(key)
      const old = native.get(normalised)
      if (!native.delete(normalised)) return MISSING
      this.changes.structural()
      return old
    }
    const handle = this.find(key, where)
    return handle === MISSING ? MISSING : this.removeAt(handle)
  }

  replace(key: K, value: V): V | undefined {
    const handle = this.find(key, 'HashMap.replace')
    return handle === MISSING ? undefined : this.overwrite(handle, value)
  }

  getOrInsert(key: K, value: V): V {
    const op = this.operation('HashMap.getOrInsert')
    const normalised = normalise(key)
    const probe = this.store.probe(normalised, op)
    const handle = this.store.find(normalised, probe, op)
    if (handle !== MISSING) return this.store.valueAt(handle)
    this.store.insert(normalised, probe, value)
    this.changes.structural()
    return value
  }

  getOrInsertComputed(key: K, fn: (key: K) => V): V {
    const where = 'HashMap.getOrInsertComputed'
    requireFunction(fn, where, 'fn')
    const normalised = normalise(key)
    const op = this.operation(where)
    const probe = this.store.probe(normalised, op)
    const handle = this.store.find(normalised, probe, op)
    if (handle !== MISSING) return this.store.valueAt(handle)
    const value = apply(fn, undefined, [normalised]) as V
    // The callback may have changed the map: look again, with the probe already derived.
    const again = this.operation(where)
    const now = this.store.find(normalised, probe, again)
    if (now !== MISSING) {
      this.overwrite(now, value)
    } else {
      this.store.insert(normalised, probe, value)
      this.changes.structural()
    }
    return value
  }

  compute(
    key: K,
    fn: (value: V | undefined, key: K, map: MapCollection<K, V>) => V | undefined,
  ): V | undefined {
    const where = 'HashMap.compute'
    requireFunction(fn, where, 'fn')
    const normalised = normalise(key)
    const op = this.operation(where)
    const probe = this.store.probe(normalised, op)
    const handle = this.store.find(normalised, probe, op)
    const start = this.changes.structure
    const old = handle === MISSING ? undefined : this.store.valueAt(handle)
    const result = apply(fn, undefined, [old, normalised, this.facade]) as V | undefined
    this.checkCallback(start, where)
    if (result === undefined) {
      if (handle !== MISSING) this.removeAt(handle)
    } else if (handle !== MISSING) {
      this.overwrite(handle, result)
    } else {
      this.store.insert(normalised, probe, result)
      this.changes.structural()
    }
    return result
  }

  computeIfPresent(
    key: K,
    fn: (value: V, key: K, map: MapCollection<K, V>) => V | undefined,
  ): V | undefined {
    const where = 'HashMap.computeIfPresent'
    requireFunction(fn, where, 'fn')
    const normalised = normalise(key)
    const handle = this.find(normalised, where)
    if (handle === MISSING) return undefined
    const start = this.changes.structure
    const result = apply(fn, undefined, [this.store.valueAt(handle), normalised, this.facade]) as
      | V
      | undefined
    this.checkCallback(start, where)
    if (result === undefined) this.removeAt(handle)
    else this.overwrite(handle, result)
    return result
  }

  merge(
    key: K,
    value: V,
    fn: (old: V, value: V, key: K, map: MapCollection<K, V>) => V | undefined,
  ): V | undefined {
    const where = 'HashMap.merge'
    requireFunction(fn, where, 'fn')
    const normalised = normalise(key)
    const op = this.operation(where)
    const probe = this.store.probe(normalised, op)
    const handle = this.store.find(normalised, probe, op)
    if (handle === MISSING) {
      this.store.insert(normalised, probe, value)
      this.changes.structural()
      return value
    }
    const start = this.changes.structure
    const result = apply(fn, undefined, [
      this.store.valueAt(handle),
      value,
      normalised,
      this.facade,
    ]) as V | undefined
    this.checkCallback(start, where)
    if (result === undefined) this.removeAt(handle)
    else this.overwrite(handle, result)
    return result
  }

  replaceAll(fn: (value: V, key: K, map: MapCollection<K, V>) => V): void {
    const where = 'HashMap.replaceAll'
    requireFunction(fn, where, 'fn')
    const start = this.changes.structure
    const handles = this.store.handles()
    for (let step = handles.next(); step.done !== true; step = handles.next()) {
      const handle = step.value
      const result = apply(fn, undefined, [
        this.store.valueAt(handle),
        this.store.keyAt(handle),
        this.facade,
      ]) as V
      this.checkCallback(start, where)
      this.overwrite(handle, result)
    }
  }

  clear(): void {
    if (this.store.size === 0) return
    this.store.clear()
    this.changes.structural()
  }

  /**
   * Returns the handle of the mapping `handle` stood for: `handle` itself while stored, otherwise a
   * mapping with an equal key found by the stored probe (no `key` or `hash` call), or `MISSING`.
   */
  relocate(handle: unknown, key: K, probe: unknown, where: string): unknown {
    if (this.store.holds(handle)) return handle
    return this.store.find(key, probe, this.operation(where))
  }

  /** Removes a mapping by handle, or by its stored probe when that handle is gone. */
  removeHandle(handle: unknown, where: string): void {
    const found = this.relocate(handle, this.store.keyAt(handle), this.store.probeAt(handle), where)
    if (found !== MISSING) this.removeAt(found)
  }

  /** Removes the mappings `doomed` accepts, deciding all of them first; returns whether any. */
  removeWhere(doomed: (handle: unknown) => boolean): boolean {
    const chosen: unknown[] = []
    const handles = this.store.handles()
    for (let step = handles.next(); step.done !== true; step = handles.next()) {
      if (doomed(step.value)) chosen.push(step.value)
    }
    if (chosen.length === 0) return false
    for (const handle of chosen) this.store.removeHandle(handle)
    this.changes.structural()
    return true
  }

  /**
   * A live cursor over the mappings, projected by `project` from the handle and the value read
   * when the mapping was reached (so a mapping deleted after `hasNext()` still yields its value);
   * removal is by stored mapping.
   */
  cursor<E>(project: (handle: unknown, value: V) => E, where: string): Cursor<E> {
    return new LiveCursor<E, Reached<V>>(
      new MappedLiveIterator(
        this.store.handles(),
        (handle): Reached<V> => [handle, this.valueAt(handle)],
      ),
      (reached) => this.removeHandle(reached[0], where),
      where,
      (reached) => project(reached[0], reached[1]),
    )
  }

  /** A new entry for a stored mapping; `value` is its value when known (a reached mapping). */
  entryAt(handle: unknown, value: V = this.valueAt(handle)): MapEntry<K, V> {
    return new MapEntryHandle(this, handle, this.store.probeAt(handle), value)
  }

  keySet(): SetCollection<K> {
    return new HashMapKeySet(this)
  }

  entrySet(): SetCollection<MapEntry<K, V>> {
    return new HashMapEntrySet(this)
  }

  valueCollection(): Collection<V> {
    return new HashMapValues(this)
  }

  /** A new engine for `facade` with the same equality and the same stored keys and hashes. */
  copy(facade: MapCollection<K, V>): HashMapEngine<K, V> {
    const engine = new HashMapEngine(facade, this.equality, this.store.copy())
    engine.makers = this.makers
    return engine
  }
}
