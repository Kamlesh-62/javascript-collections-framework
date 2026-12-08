// The engine behind `HashSet`. The public class holds one engine and delegates to it, so nothing
// here reaches the published types.
//
// The engine picks one store at construction and keeps it: a native `Set` (SameValueZero), a
// native `Map` from derived key to member (a `key` function), or seeded buckets (an equivalence).
// Every store keeps insertion order in native storage, so iteration is live exactly as a native
// `Set`'s is. A member's derived key or hash is computed once, when it is stored, and reused for
// every later removal by stored entry.

import type { Cursor } from '../../interfaces/collection'
import type { SetCollection } from '../../interfaces/set'
import {
  type HashFunction,
  type KeyOf,
  type ProtocolMethods,
  protocolOf,
  sameValueZero,
} from '../equality'
import type { CheckedEquivalence } from '../equivalence'
import { LiveCursor, MappedLiveIterator, NativeLiveIterator } from '../iteration'
import { deriveKey } from '../key'
import { maker, NO_MEMBER, type SetMakers } from '../set-algebra'
import { AbstractSet } from '../skeletons/abstract-set'
import { type HashEquality, normalise, Operation } from './hash-support'
import { type BucketEntry, BucketTable } from './hash-table'

/**
 * How a set decides that two values are equal.
 *
 * @internal
 */
export type HashSetEquality<E> = HashEquality<E>

/**
 * Storage for one equality. Handles are what the store's live iteration yields (members, map
 * entries or bucket entries); removing by handle never calls user code.
 *
 * @internal
 */
export interface Store<E> {
  readonly size: number
  has(value: E, op: Operation): boolean
  /** The stored member equal to `value`, or `NO_MEMBER`. */
  find(value: E, op: Operation): E | typeof NO_MEMBER
  /** Adds `value` unless an equal member is stored; returns whether it was added. */
  add(value: E, op: Operation): boolean
  delete(value: E, op: Operation): boolean
  clear(): void
  values(): IterableIterator<E>
  handles(): Iterator<unknown>
  member(handle: unknown): E
  /** Whether the entry `handle` stands for is still stored. */
  holds(handle: unknown): boolean
  removeHandle(handle: unknown): void
  /** A membership test of stored handles against `items`, under this store's equality. */
  lookup(items: readonly E[], op: Operation): (handle: unknown) => boolean
  memberHashes(hash: HashFunction): number
  copy(): Store<E>
  /**
   * The native `Set` that holds the members, when they are compared with SameValueZero and no
   * user code runs on a lookup; `undefined` for the keyed and bucket stores.
   */
  nativeSet(): Set<E> | undefined
}

class NativeStore<E> implements Store<E> {
  private readonly set: Set<E>

  constructor(set: Set<E>) {
    this.set = set
  }

  get size(): number {
    return this.set.size
  }

  has(value: E): boolean {
    return this.set.has(value)
  }

  find(value: E): E | typeof NO_MEMBER {
    return this.set.has(value) ? value : NO_MEMBER
  }

  add(value: E): boolean {
    const before = this.set.size
    this.set.add(value)
    return this.set.size !== before
  }

  delete(value: E): boolean {
    return this.set.delete(value)
  }

  clear(): void {
    this.set.clear()
  }

  values(): IterableIterator<E> {
    return new NativeLiveIterator(this.set.values())
  }

  handles(): Iterator<unknown> {
    return this.set.values()
  }

  member(handle: unknown): E {
    return handle as E
  }

  holds(handle: unknown): boolean {
    return this.set.has(handle as E)
  }

  removeHandle(handle: unknown): void {
    this.set.delete(handle as E)
  }

  lookup(items: readonly E[]): (handle: unknown) => boolean {
    const set = new Set<E>(items)
    return (handle) => set.has(handle as E)
  }

  memberHashes(hash: HashFunction): number {
    let sum = 0
    for (const element of this.set) sum = (sum + hash(element)) | 0
    return sum
  }

  copy(): Store<E> {
    return new NativeStore(new Set(this.set))
  }

  nativeSet(): Set<E> {
    return this.set
  }
}

type KeyedEntry<E> = [unknown, E]

class KeyedStore<E> implements Store<E> {
  private readonly key: KeyOf<E>
  private readonly map: Map<unknown, E>

  constructor(key: KeyOf<E>, map: Map<unknown, E>) {
    this.key = key
    this.map = map
  }

  get size(): number {
    return this.map.size
  }

  private keyOf(value: E, op: Operation): unknown {
    return op.after(deriveKey(this.key, value, op.where))
  }

  has(value: E, op: Operation): boolean {
    return this.map.has(this.keyOf(value, op))
  }

  find(value: E, op: Operation): E | typeof NO_MEMBER {
    const key = this.keyOf(value, op)
    return this.map.has(key) ? (this.map.get(key) as E) : NO_MEMBER
  }

  add(value: E, op: Operation): boolean {
    const key = this.keyOf(value, op)
    if (this.map.has(key)) return false
    this.map.set(key, value)
    return true
  }

  delete(value: E, op: Operation): boolean {
    return this.map.delete(this.keyOf(value, op))
  }

  clear(): void {
    this.map.clear()
  }

  values(): IterableIterator<E> {
    return new NativeLiveIterator(this.map.values())
  }

  handles(): Iterator<unknown> {
    return this.map.entries()
  }

  member(handle: unknown): E {
    return (handle as KeyedEntry<E>)[1]
  }

  holds(handle: unknown): boolean {
    const [key, value] = handle as KeyedEntry<E>
    return this.map.has(key) && sameValueZero(this.map.get(key), value)
  }

  removeHandle(handle: unknown): void {
    this.map.delete((handle as KeyedEntry<E>)[0])
  }

  lookup(items: readonly E[], op: Operation): (handle: unknown) => boolean {
    const keys = new Set<unknown>()
    for (const item of items) keys.add(this.keyOf(item, op))
    return (handle) => keys.has((handle as KeyedEntry<E>)[0])
  }

  memberHashes(hash: HashFunction): number {
    let sum = 0
    for (const key of this.map.keys()) sum = (sum + hash(key)) | 0
    return sum
  }

  nativeSet(): undefined {
    return undefined
  }

  copy(): Store<E> {
    return new KeyedStore(this.key, new Map(this.map))
  }
}

function entryValue<E>(entry: BucketEntry<E>): E {
  return entry.value
}

class BucketStore<E> implements Store<E> {
  private readonly equivalence: CheckedEquivalence
  private readonly builtIn: boolean
  private readonly table: BucketTable<E>

  constructor(equivalence: CheckedEquivalence, builtIn: boolean, table: BucketTable<E>) {
    this.equivalence = equivalence
    this.builtIn = builtIn
    this.table = table
  }

  get size(): number {
    return this.table.size
  }

  /** The protocol methods of `value`, read once per operation, for the built-in equivalence. */
  private methodsOf(value: E): ProtocolMethods | undefined {
    return this.builtIn ? protocolOf(value) : undefined
  }

  private hashOf(value: E, op: Operation, methods: ProtocolMethods | undefined): number {
    return op.after(this.equivalence.hash(value, op.where, methods))
  }

  private locate(
    value: E,
    hash: number,
    op: Operation,
    methods: ProtocolMethods | undefined,
  ): BucketEntry<E> | undefined {
    const equivalence = this.equivalence
    return this.table.find(hash, (stored) =>
      op.after(equivalence.equals(value, stored, op.where, methods)),
    )
  }

  has(value: E, op: Operation): boolean {
    const methods = this.methodsOf(value)
    return this.locate(value, this.hashOf(value, op, methods), op, methods) !== undefined
  }

  find(value: E, op: Operation): E | typeof NO_MEMBER {
    const methods = this.methodsOf(value)
    const entry = this.locate(value, this.hashOf(value, op, methods), op, methods)
    return entry === undefined ? NO_MEMBER : entry.value
  }

  add(value: E, op: Operation): boolean {
    const methods = this.methodsOf(value)
    const hash = this.hashOf(value, op, methods)
    if (this.locate(value, hash, op, methods) !== undefined) return false
    this.table.insert(hash, value)
    return true
  }

  delete(value: E, op: Operation): boolean {
    const methods = this.methodsOf(value)
    const entry = this.locate(value, this.hashOf(value, op, methods), op, methods)
    if (entry === undefined) return false
    this.table.remove(entry)
    return true
  }

  clear(): void {
    this.table.clear()
  }

  values(): IterableIterator<E> {
    return new MappedLiveIterator(this.table.entries(), entryValue)
  }

  handles(): Iterator<unknown> {
    return this.table.entries()
  }

  member(handle: unknown): E {
    return (handle as BucketEntry<E>).value
  }

  holds(handle: unknown): boolean {
    return this.table.contains(handle as BucketEntry<E>)
  }

  removeHandle(handle: unknown): void {
    this.table.remove(handle as BucketEntry<E>)
  }

  lookup(items: readonly E[], op: Operation): (handle: unknown) => boolean {
    const argument = new BucketTable<E>()
    for (const item of items) argument.insert(this.hashOf(item, op, this.methodsOf(item)), item)
    const equivalence = this.equivalence
    return (handle) => {
      const entry = handle as BucketEntry<E>
      return (
        argument.find(entry.hash, (item) =>
          op.after(equivalence.equals(entry.value, item, op.where)),
        ) !== undefined
      )
    }
  }

  memberHashes(hash: HashFunction): number {
    let sum = 0
    for (const entry of this.table.entries()) {
      sum = (sum + (this.builtIn ? hash(entry.value) : entry.hash)) | 0
    }
    return sum
  }

  nativeSet(): undefined {
    return undefined
  }

  copy(): Store<E> {
    return new BucketStore(this.equivalence, this.builtIn, this.table.copy())
  }
}

function newStore<E>(equality: HashSetEquality<E>): Store<E> {
  switch (equality.kind) {
    case 'native':
      return new NativeStore(new Set<E>())
    case 'keyed':
      return new KeyedStore(equality.key, new Map<unknown, E>())
    default:
      return new BucketStore(equality.equivalence, equality.builtIn, new BucketTable<E>())
  }
}

/**
 * A set whose members are compared with SameValueZero, by derived key, or by an equivalence, and
 * kept in insertion order with live iteration.
 *
 * @internal
 */
export class HashSetEngine<E> extends AbstractSet<E> {
  private readonly store: Store<E>
  private readonly facade: SetCollection<E>
  private readonly equality: HashSetEquality<E>
  /** The makers of result sets, given by the public class. */
  makers: SetMakers | undefined = undefined

  /**
   * @param facade - The public set, for identity and callbacks.
   * @param equality - How members are compared.
   * @param store - The storage to use; a new empty one by default.
   */
  constructor(
    facade: SetCollection<E>,
    equality: HashSetEquality<E>,
    store: Store<E> = newStore(equality),
  ) {
    super()
    this.facade = facade
    this.equality = equality
    this.store = store
    this.native = store.nativeSet()
  }

  /**
   * The store's native `Set` when no user code runs on a lookup (the default SameValueZero set):
   * `has`, `add` and `delete` then call it once, with no `Operation` and no label.
   */
  private readonly native: Set<E> | undefined

  get owner(): SetCollection<E> {
    return this.facade
  }

  get [Symbol.toStringTag](): string {
    return 'HashSet'
  }

  get size(): number {
    return this.store.size
  }

  [Symbol.iterator](): IterableIterator<E> {
    return this.store.values()
  }

  /** Starts an operation whose errors name `HashSet.<method>`. */
  private operation(method: string): Operation {
    return new Operation(this.changes, `${this.className}.${method}`)
  }

  protected hasMember(element: E, method: string): boolean {
    const native = this.native
    if (native !== undefined) return native.has(normalise(element))
    return this.store.has(normalise(element), this.operation(method))
  }

  add(element: E): this {
    const native = this.native
    if (native !== undefined) {
      const before = native.size
      native.add(normalise(element))
      if (native.size !== before) this.changes.structural()
      return this
    }
    this.addElement(element, this.operation('add'))
    return this
  }

  /** Adds each element of `elements` in order, naming `where` in errors (construction). */
  addInitial(elements: Iterable<E>, where: string): void {
    const native = this.native
    if (native !== undefined) {
      // One native call per element: the size tells a new member from a present one.
      for (const element of elements) {
        const before = native.size
        native.add(normalise(element))
        if (native.size !== before) this.changes.structural()
      }
      return
    }
    for (const element of elements) this.addElement(element, new Operation(this.changes, where))
  }

  private addElement(element: E, op: Operation): boolean {
    const added = this.store.add(normalise(element), op)
    if (added) this.changes.structural()
    return added
  }

  override delete(element: E): boolean {
    return this.deleteElement(element, 'delete')
  }

  private deleteElement(element: E, method: string): boolean {
    const native = this.native
    const removed =
      native !== undefined
        ? native.delete(normalise(element))
        : this.store.delete(normalise(element), this.operation(method))
    if (removed) this.changes.structural()
    return removed
  }

  override clear(): void {
    if (this.store.size === 0) return
    this.store.clear()
    this.changes.structural()
  }

  cursor(): Cursor<E> {
    const store = this.store
    return new LiveCursor<E, unknown>(
      store.handles(),
      (handle) => {
        if (store.holds(handle)) {
          store.removeHandle(handle)
          this.changes.structural()
        } else {
          this.deleteElement(store.member(handle), 'cursor')
        }
      },
      `${this.className}.cursor`,
      (handle) => store.member(handle),
    )
  }

  override addAll(elements: Iterable<E>): boolean {
    const items = this.readAll(elements, 'addAll')
    let added = false
    for (const item of items) if (this.addElement(item, this.operation('addAll'))) added = true
    return added
  }

  override removeAll(elements: Iterable<E>): boolean {
    return this.removeMatching('removeAll', elements, true)
  }

  override retainAll(elements: Iterable<E>): boolean {
    return this.removeMatching('retainAll', elements, false)
  }

  /**
   * Builds a lookup of `elements` under this set's equality (user code runs only here and while
   * probing it), decides every member, then removes the decided ones by stored entry.
   */
  private removeMatching(method: string, elements: Iterable<E>, remove: boolean): boolean {
    const items = this.readAll(elements, method)
    for (let i = 0; i < items.length; i++) items[i] = normalise(items[i] as E)
    const op = this.operation(method)
    const matches = this.store.lookup(items, op)
    const doomed: unknown[] = []
    for (const handle of this.handleArray()) if (matches(handle) === remove) doomed.push(handle)
    if (doomed.length === 0) return false
    for (const handle of doomed) this.store.removeHandle(handle)
    this.changes.structural()
    return true
  }

  /** Removes the members marked in `flags` (iteration order) by stored entry. */
  protected override removeMarked(flags: readonly boolean[]): void {
    const handles = this.handleArray()
    let removed = false
    for (let i = 0; i < handles.length; i++) {
      if (flags[i] === true) {
        this.store.removeHandle(handles[i])
        removed = true
      }
    }
    if (removed) this.changes.structural()
  }

  private handleArray(): unknown[] {
    const out: unknown[] = []
    const handles = this.store.handles()
    for (let step = handles.next(); step.done !== true; step = handles.next()) out.push(step.value)
    return out
  }

  protected memberHashes(hash: HashFunction): number {
    return this.store.memberHashes(hash)
  }

  newResult(method: string): SetCollection<E> {
    return maker(this.makers, 'hashed', this.errorLabel(method))<E>(this.equality)
  }

  override memberFor(value: E, method: string): E | typeof NO_MEMBER {
    const element = normalise(value)
    const native = this.native
    if (native !== undefined) return native.has(element) ? element : NO_MEMBER
    return this.store.find(element, this.operation(method))
  }

  /** A new engine for `facade` with the same equality and the same stored keys and hashes. */
  copy(facade: SetCollection<E>): HashSetEngine<E> {
    const engine = new HashSetEngine(facade, this.equality, this.store.copy())
    engine.makers = this.makers
    return engine
  }
}
