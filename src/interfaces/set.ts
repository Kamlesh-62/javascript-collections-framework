/**
 * The set interfaces: collections that hold each member once.
 *
 * @packageDocumentation
 */

import type { Collection, ReadonlyCollection } from './collection'

/**
 * What the set methods (`union`, `intersection`, `difference`, `symmetricDifference`,
 * `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`) accept: a native `Set`, any set of this library,
 * a map's key set, a native `Map`, or any object with these members.
 *
 * `size` is converted to a number (a string such as `'3'` is accepted), truncated, and must not be
 * `NaN` or negative; `has` and `keys` must be functions; `keys()` must return an object with a
 * `next` method. The iterator need not be iterable itself.
 *
 * @example
 * ```ts
 * const evens: ReadonlySetLike<number> = {
 *   size: Infinity,
 *   has: (n) => n % 2 === 0,
 *   keys: () => [][Symbol.iterator](),
 * }
 * new HashSet([1, 2, 3, 4]).intersection(evens) // HashSet(2) {2, 4}
 * ```
 */
export interface ReadonlySetLike<E> {
  /** The number of values; read once and converted to a number. */
  readonly size: number
  /** Whether `value` is one of the values. */
  has(value: E): boolean
  /** An iterator over the values. */
  keys(): Iterator<E>
}

/**
 * The read-only view of a set: a collection with no two equal members, readable the way native
 * `Set` is (`size`, `has`, `keys`, `values`, `entries`, `forEach`), so native set methods and
 * `new Set(set)` accept it.
 *
 * Two sets are equal when they have the same size and each has every member of the other,
 * whatever their insertion order.
 *
 * @example
 * ```ts
 * function overlap<E>(a: ReadonlySetCollection<E>, b: ReadonlySetCollection<E>): E[] {
 *   return a.toArray().filter((element) => b.has(element))
 * }
 * ```
 */
export interface ReadonlySetCollection<E> extends ReadonlyCollection<E> {
  /**
   * Returns an iterator over the members, as `values()` does (native `Set` has both).
   *
   * Time: O(1) to create; each step amortised O(1) unless the implementation documents otherwise.
   *
   * @returns A new iterator.
   */
  keys(): IterableIterator<E>
  /**
   * Returns an iterator over the members.
   *
   * Time: O(1) to create; each step amortised O(1) unless the implementation documents otherwise.
   *
   * @returns A new iterator.
   */
  values(): IterableIterator<E>
  /**
   * Returns an iterator over `[member, member]` pairs, as native `Set` does.
   *
   * Time: O(1) to create; each step amortised O(1) unless the implementation documents otherwise.
   *
   * @returns A new iterator.
   */
  entries(): IterableIterator<[E, E]>
  /**
   * Calls `action(member, member, set)` for each member, with `this` set to `thisArg`, as native
   * `Set` does.
   *
   * Time: O(n) plus the calls.
   *
   * @param action - Called with each member twice and the set.
   * @param thisArg - The `this` value for `action`.
   * @throws TypeError when `action` is not a function.
   */
  forEach(
    action: (element: E, same: E, set: ReadonlySetCollection<E>) => void,
    thisArg?: unknown,
  ): void
  /**
   * Returns a new set holding the members of this set, then each value of `other` that this set
   * does not hold, as native `Set.prototype.union` does. Membership is decided with this set's
   * equality; the result is a new set of this set's kind (see the set's documentation).
   *
   * Time: O(n + m) average for hash sets, O((n + m) log(n + m)) for sorted sets, plus the calls to
   * `other`.
   *
   * @param other - A set-like value: a `Set`, a library set or key view, or any object with
   *   `size`, `has` and `keys`.
   * @returns A new set.
   * @throws TypeError when `other` is not an object, its `size` is `NaN`, or `has`/`keys` is not a
   *   function.
   * @throws RangeError when `other.size` is negative.
   * @throws UnsupportedOperationError when this set is a map's `entrySet()` or a read-only view of
   *   one, before `other` is read.
   * @throws ConcurrentModificationError when this set is sorted, or a map entry view, and a call
   *   to `other` changed it.
   * @throws Whatever `add` of the result throws: a natural-order sorted set rejects `null` with
   *   `NullElementError` and values it cannot compare with `ClassCastError`.
   *
   * @example
   * ```ts
   * new HashSet([1, 2]).union(new Set([2, 3])) // HashSet(3) {1, 2, 3}
   * ```
   */
  union(other: ReadonlySetLike<E>): ReadonlySetCollection<E>
  /**
   * Returns a new set holding the members of this set that `other` also has, as native
   * `Set.prototype.intersection` does: when this set is the larger, the values of `other` are
   * walked and this set's own equal member is stored.
   *
   * Time: O(min(n, m)) average for hash sets, O(min(n, m) log n) for sorted sets, plus the calls to
   * `other`.
   *
   * @param other - A set-like value.
   * @returns A new set.
   * @throws TypeError, RangeError, UnsupportedOperationError, ConcurrentModificationError or the
   *   result's `add` errors, as `union` does.
   *
   * @example
   * ```ts
   * new HashSet([1, 2, 3]).intersection(new Set([2, 3, 4])) // HashSet(2) {2, 3}
   * ```
   */
  intersection(other: ReadonlySetLike<E>): ReadonlySetCollection<E>
  /**
   * Returns a new set holding the members of this set that `other` does not have, as native
   * `Set.prototype.difference` does.
   *
   * Time: O(n + m) average for hash sets, O((n + m) log n) for sorted sets, plus the calls to
   * `other`.
   *
   * @param other - A set-like value.
   * @returns A new set.
   * @throws TypeError, RangeError, UnsupportedOperationError, ConcurrentModificationError or the
   *   result's `add` errors, as `union` does.
   *
   * @example
   * ```ts
   * new HashSet([1, 2, 3]).difference(new Set([2])) // HashSet(2) {1, 3}
   * ```
   */
  difference(other: ReadonlySetLike<E>): ReadonlySetCollection<E>
  /**
   * Returns a new set holding the values in exactly one of this set and `other`, as native
   * `Set.prototype.symmetricDifference` does.
   *
   * Time: O(n + m) average for hash sets, O((n + m) log(n + m)) for sorted sets, plus the calls to
   * `other`.
   *
   * @param other - A set-like value.
   * @returns A new set.
   * @throws TypeError, RangeError, UnsupportedOperationError, ConcurrentModificationError or the
   *   result's `add` errors, as `union` does.
   *
   * @example
   * ```ts
   * new HashSet([1, 2]).symmetricDifference(new Set([2, 3])) // HashSet(2) {1, 3}
   * ```
   */
  symmetricDifference(other: ReadonlySetLike<E>): ReadonlySetCollection<E>
  /**
   * Returns whether `other` has every member of this set, as native `Set.prototype.isSubsetOf`
   * does; `false` at once when this set is larger.
   *
   * Time: O(n) plus the calls to `other.has`, with n the size at the start of the call plus members added during it; stops at the first member `other` lacks.
   *
   * @param other - A set-like value.
   * @returns `true` when every member is in `other`.
   * @throws TypeError or RangeError for an invalid `other`, and ConcurrentModificationError, as
   *   `union` does.
   *
   * @example
   * ```ts
   * new HashSet([1, 2]).isSubsetOf(new Set([1, 2, 3])) // true
   * ```
   */
  isSubsetOf(other: ReadonlySetLike<E>): boolean
  /**
   * Returns whether this set has every value of `other`, as native `Set.prototype.isSupersetOf`
   * does; `false` at once when this set is smaller.
   *
   * Time: O(m) average for hash sets, O(m log n) for sorted sets, plus the calls to `other`; stops
   * at the first value this set lacks (closing `other`'s iterator).
   *
   * @param other - A set-like value.
   * @returns `true` when every value of `other` is a member.
   * @throws TypeError or RangeError for an invalid `other`, and ConcurrentModificationError, as
   *   `union` does.
   *
   * @example
   * ```ts
   * new HashSet([1, 2, 3]).isSupersetOf(new Set([1, 3])) // true
   * ```
   */
  isSupersetOf(other: ReadonlySetLike<E>): boolean
  /**
   * Returns whether this set and `other` share no value, as native `Set.prototype.isDisjointFrom`
   * does.
   *
   * Time: O(min(n, m)) average for hash sets, O(min(n, m) log n) for sorted sets, plus the calls to
   * `other`; stops at the first shared value.
   *
   * @param other - A set-like value.
   * @returns `true` when no value is in both.
   * @throws TypeError or RangeError for an invalid `other`, and ConcurrentModificationError, as
   *   `union` does.
   *
   * @example
   * ```ts
   * new HashSet([1, 2]).isDisjointFrom(new Set([3])) // true
   * ```
   */
  isDisjointFrom(other: ReadonlySetLike<E>): boolean
}

/**
 * A set: a collection with no two equal members. `add` keeps the member already present when an
 * equal one is added.
 *
 * @example
 * ```ts
 * function addEach<E>(set: SetCollection<E>, elements: E[]): number {
 *   const before = set.size
 *   set.addAll(elements)
 *   return set.size - before
 * }
 * ```
 */
export interface SetCollection<E> extends Collection<E>, ReadonlySetCollection<E> {
  /**
   * Calls `action(member, member, set)` for each member, with `this` set to `thisArg`, as native
   * `Set` does.
   *
   * Time: O(n) plus the calls.
   *
   * @param action - Called with each member twice and the set.
   * @param thisArg - The `this` value for `action`.
   * @throws TypeError when `action` is not a function.
   */
  forEach(action: (element: E, same: E, set: SetCollection<E>) => void, thisArg?: unknown): void
  /** As {@link ReadonlySetCollection.union}, returning a new set of this set's kind. Time: as there. */
  union(other: ReadonlySetLike<E>): SetCollection<E>
  /** As {@link ReadonlySetCollection.intersection}, returning a new set of this set's kind. Time: as there. */
  intersection(other: ReadonlySetLike<E>): SetCollection<E>
  /** As {@link ReadonlySetCollection.difference}, returning a new set of this set's kind. Time: as there. */
  difference(other: ReadonlySetLike<E>): SetCollection<E>
  /** As {@link ReadonlySetCollection.symmetricDifference}, returning a new set of this set's kind. Time: as there. */
  symmetricDifference(other: ReadonlySetLike<E>): SetCollection<E>
}
