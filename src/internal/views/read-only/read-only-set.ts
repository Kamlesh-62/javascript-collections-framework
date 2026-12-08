// Read-only sets over another set: plain, sequenced and sorted. Membership, equality, hashing,
// iteration, `forEach` and cursors are the source's; members can be mapped on the way out (a map's
// entries become read-only entries). Every change is refused before its arguments are looked at.

import type { Comparator } from '../../../functions/comparators'
import type { Cursor } from '../../../interfaces/collection'
import type { ReadonlySequencedSet, SequencedSet } from '../../../interfaces/sequenced-set'
import type { ReadonlySetCollection, ReadonlySetLike, SetCollection } from '../../../interfaces/set'
import type {
  BoundOptions,
  ReadonlySortedSet,
  SortedSet,
  SubSetOptions,
} from '../../../interfaces/sorted-set'
import { SEQUENCED_COLLECTION_BRAND, SORTED_SET_BRAND } from '../../brand'
import { type HashFunction, hashCodeSymbol } from '../../equality'
import { apply } from '../../intrinsics'
import { NO_MEMBER } from '../../set-algebra'
import { AbstractSet } from '../../skeletons/abstract-set'
import { unsupportedResult } from '../map-entry'
import { ReadOnlyCursor } from './read-only-cursor'
import { empty, refuse } from './refuse'
import { type ReadOnlyKind, registerReadOnly } from './registry'
import { hideSource, ReadOnlyIterator, SOURCE } from './source-key'

/** The names of the set methods a read-only view hands to its source. */
type SetMethod =
  | 'union'
  | 'intersection'
  | 'difference'
  | 'symmetricDifference'
  | 'isSubsetOf'
  | 'isSupersetOf'
  | 'isDisjointFrom'

/**
 * A read-only view of `source`, printed with `tag`. With `reveal`, each member is passed through
 * it before it is handed out.
 *
 * @internal
 */
export class ReadOnlySet<E> extends AbstractSet<E> {
  declare readonly [SOURCE]: ReadonlySetCollection<E>
  private readonly tag: string
  protected readonly reveal: ((member: E) => E) | undefined

  /**
   * @param kind - The family the view registers as; each library subclass passes its own.
   * @param exact - The class whose instances register as `kind`; an instance of any other class,
   *   such as a subclass defined outside the library, is not registered.
   */
  constructor(
    source: ReadonlySetCollection<E>,
    tag: string,
    reveal?: (member: E) => E,
    kind: ReadOnlyKind = 'set',
    exact: unknown = ReadOnlySet,
  ) {
    super()
    hideSource(this, source)
    this.tag = tag
    this.reveal = reveal
    registerReadOnly(this, new.target === exact ? kind : undefined, source, tag, reveal)
  }

  get owner(): SetCollection<E> {
    return this
  }

  get [Symbol.toStringTag](): string {
    return this.tag
  }

  get size(): number {
    return this[SOURCE].size
  }

  override get revision(): number {
    return this[SOURCE].revision
  }

  override isEmpty(): boolean {
    return this[SOURCE].isEmpty()
  }

  /** `member` as handed out: through `reveal` when there is one. */
  protected shown(member: E): E {
    return this.reveal === undefined ? member : this.reveal(member)
  }

  [Symbol.iterator](): IterableIterator<E> {
    const members = this[SOURCE][Symbol.iterator]()
    return new ReadOnlyIterator(members, this.reveal)
  }

  protected hasMember(element: E, _method: string): boolean {
    return this[SOURCE].has(element)
  }

  protected memberHashes(hash: HashFunction): number {
    return this[SOURCE][hashCodeSymbol](hash)
  }

  // ── The set methods ──
  //
  // A plain view hands the call to its source, whose result is a new mutable set. A view that
  // reveals its members (an entry set) runs the methods itself, on the members it hands out, so
  // `other` and the result never see a member that could change the source; only the result kind
  // comes from the source.

  /** The source, when it comes from this copy of the library. */
  private get backing(): AbstractSet<E> | undefined {
    const source = this[SOURCE]
    return source instanceof AbstractSet ? source : undefined
  }

  newResult(method: string): SetCollection<E> {
    // A view that hands out read-only entries is a view of map entries, which make no new sets.
    if (this.reveal !== undefined) throw unsupportedResult(this.errorLabel(method))
    const backing = this.backing
    if (backing === undefined) {
      throw new TypeError(`${this.className}.${method}: the backing set cannot make a result set`)
    }
    return backing.newResult(method)
  }

  override memberFor(element: E, method: string): E | typeof NO_MEMBER {
    const backing = this.backing
    if (backing === undefined) return this[SOURCE].has(element) ? element : NO_MEMBER
    const member = backing.memberFor(element, method)
    return member === NO_MEMBER ? member : this.shown(member)
  }

  override structureMark(): number {
    const backing = this.backing
    return backing === undefined ? -1 : backing.structureMark()
  }

  /** Calls the source's own set method `method`, or throws when it has none. */
  private forward(method: SetMethod, other: unknown): unknown {
    const source = this[SOURCE] as unknown as Record<string, unknown>
    const own = source[method]
    if (typeof own !== 'function') {
      throw new TypeError(`${this.className}.${method}: the backing set has no ${method} method`)
    }
    return apply(own as (other: unknown) => unknown, source, [other])
  }

  override union(other: ReadonlySetLike<E>): ReturnType<this['newResult']> {
    if (this.reveal !== undefined) return super.union(other)
    return this.forward('union', other) as ReturnType<this['newResult']>
  }

  override intersection(other: ReadonlySetLike<E>): ReturnType<this['newResult']> {
    if (this.reveal !== undefined) return super.intersection(other)
    return this.forward('intersection', other) as ReturnType<this['newResult']>
  }

  override difference(other: ReadonlySetLike<E>): ReturnType<this['newResult']> {
    if (this.reveal !== undefined) return super.difference(other)
    return this.forward('difference', other) as ReturnType<this['newResult']>
  }

  override symmetricDifference(other: ReadonlySetLike<E>): ReturnType<this['newResult']> {
    if (this.reveal !== undefined) return super.symmetricDifference(other)
    return this.forward('symmetricDifference', other) as ReturnType<this['newResult']>
  }

  override isSubsetOf(other: ReadonlySetLike<E>): boolean {
    if (this.reveal !== undefined) return super.isSubsetOf(other)
    return this.forward('isSubsetOf', other) as boolean
  }

  override isSupersetOf(other: ReadonlySetLike<E>): boolean {
    if (this.reveal !== undefined) return super.isSupersetOf(other)
    return this.forward('isSupersetOf', other) as boolean
  }

  override isDisjointFrom(other: ReadonlySetLike<E>): boolean {
    if (this.reveal !== undefined) return super.isDisjointFrom(other)
    return this.forward('isDisjointFrom', other) as boolean
  }

  override equals(other: unknown): boolean {
    if (other === this) return true
    // A set that reveals its members (an entry set) compares through the revealed members, so
    // `other` is never handed an entry that could change the source.
    return this.reveal === undefined ? this[SOURCE].equals(other) : super.equals(other)
  }

  override forEach(
    action: (element: E, same: E, set: SetCollection<E>) => void,
    thisArg?: unknown,
  ): void {
    this.requireFunction(action, 'forEach', 'action')
    this[SOURCE].forEach((member) => {
      const shown = this.shown(member)
      apply(action, thisArg, [shown, shown, this])
    })
  }

  cursor(): Cursor<E> {
    return new ReadOnlyCursor(this[SOURCE].cursor(), `${this.className}.cursor`, this.reveal)
  }

  add(_element: E): this {
    throw refuse(`${this.className}.add`)
  }

  override addAll(_elements: Iterable<E>): boolean {
    throw refuse(`${this.className}.addAll`)
  }

  override delete(_element: E): boolean {
    throw refuse(`${this.className}.delete`)
  }

  override removeAll(_elements: Iterable<E>): boolean {
    throw refuse(`${this.className}.removeAll`)
  }

  override retainAll(_elements: Iterable<E>): boolean {
    throw refuse(`${this.className}.retainAll`)
  }

  override removeIf(_predicate: (element: E) => unknown): boolean {
    throw refuse(`${this.className}.removeIf`)
  }

  override clear(): void {
    throw refuse(`${this.className}.clear`)
  }
}

/**
 * A read-only view of a sequenced set: the ends and a reversed view.
 *
 * @internal
 */
export class ReadOnlySequencedSet<E> extends ReadOnlySet<E> implements SequencedSet<E> {
  override newResult(method: string): SequencedSet<E> {
    return super.newResult(method) as SequencedSet<E>
  }

  constructor(
    source: ReadonlySequencedSet<E>,
    tag: string,
    reveal?: (member: E) => E,
    kind: ReadOnlyKind = 'sequenced-set',
    exact: unknown = ReadOnlySequencedSet,
  ) {
    super(source, tag, reveal, kind, exact)
  }

  /** Marks every sequenced collection for `isSequencedCollection`, across loaded copies. */
  get [SEQUENCED_COLLECTION_BRAND](): true {
    return true
  }

  getFirst(): E {
    if (this[SOURCE].isEmpty()) throw empty(`${this.className}.getFirst`)
    return this.shown((this[SOURCE] as ReadonlySequencedSet<E>).getFirst())
  }

  getLast(): E {
    if (this[SOURCE].isEmpty()) throw empty(`${this.className}.getLast`)
    return this.shown((this[SOURCE] as ReadonlySequencedSet<E>).getLast())
  }

  reversed(): SequencedSet<E> {
    return new ReadOnlySequencedSet(
      (this[SOURCE] as ReadonlySequencedSet<E>).reversed(),
      this.className,
      this.reveal,
    )
  }

  addFirst(_element: E): this {
    throw refuse(`${this.className}.addFirst`)
  }

  addLast(_element: E): this {
    throw refuse(`${this.className}.addLast`)
  }

  removeFirst(): E {
    throw refuse(`${this.className}.removeFirst`)
  }

  removeLast(): E {
    throw refuse(`${this.className}.removeLast`)
  }
}

/**
 * A read-only view of a sorted set: navigation, range views and a descending view.
 *
 * @internal
 */
export class ReadOnlySortedSet<E> extends ReadOnlySequencedSet<E> implements SortedSet<E> {
  override newResult(method: string): SortedSet<E> {
    return super.newResult(method) as SortedSet<E>
  }

  constructor(source: ReadonlySortedSet<E>, tag: string, reveal?: (member: E) => E) {
    super(source, tag, reveal, 'sorted-set', ReadOnlySortedSet)
  }

  /** Marks every sorted set for `isSortedSet`, across loaded copies. */
  get [SORTED_SET_BRAND](): true {
    return true
  }

  private get sorted(): ReadonlySortedSet<E> {
    return this[SOURCE] as ReadonlySortedSet<E>
  }

  comparator(): Comparator<E> | undefined {
    return this.sorted.comparator()
  }

  lower(element: E): E | undefined {
    return this.sorted.lower(element)
  }

  floor(element: E): E | undefined {
    return this.sorted.floor(element)
  }

  ceiling(element: E): E | undefined {
    return this.sorted.ceiling(element)
  }

  higher(element: E): E | undefined {
    return this.sorted.higher(element)
  }

  subSet(from: E, to: E, options?: SubSetOptions | null): SortedSet<E> {
    return new ReadOnlySortedSet(this.sorted.subSet(from, to, options), this.className)
  }

  headSet(to: E, options?: BoundOptions | null): SortedSet<E> {
    return new ReadOnlySortedSet(this.sorted.headSet(to, options), this.className)
  }

  tailSet(from: E, options?: BoundOptions | null): SortedSet<E> {
    return new ReadOnlySortedSet(this.sorted.tailSet(from, options), this.className)
  }

  override reversed(): SortedSet<E> {
    return new ReadOnlySortedSet(this.sorted.reversed(), this.className)
  }

  pollFirst(): E | undefined {
    throw refuse(`${this.className}.pollFirst`)
  }

  pollLast(): E | undefined {
    throw refuse(`${this.className}.pollLast`)
  }
}
