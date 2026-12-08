// The set methods every library set shares (`union`, `intersection`, `difference`,
// `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`), written once and
// following the steps of the native `Set` methods: the same argument checks, the same branch
// chosen by comparing sizes, the same calls to the argument's `has`, `keys` and iterator, in the
// same order. Membership in the receiver uses the receiver's own equality, and the result is a new
// set of the kind the receiver names. Native set methods are never called.

import { ConcurrentModificationError } from '../errors/errors'
import type { Comparator } from '../functions/comparators'
import type { SequencedSet } from '../interfaces/sequenced-set'
import type { SetCollection } from '../interfaces/set'
import type { SortedSet } from '../interfaces/sorted-set'
import { describeValue } from './checks'
import type { HashEquality } from './engines/hash-support'
import { apply, trunc } from './intrinsics'

/** Returned by `memberFor` when the receiver holds no member equal to the value. @internal */
export const NO_MEMBER: unique symbol = /*#__PURE__*/ Symbol('no member')

/**
 * Functions that make the empty result sets, passed down by the public classes (internal code
 * never imports them). Each family passes only the makers its sets need.
 *
 * @internal
 */
export interface SetMakers {
  /** A new, empty `HashSet` with `equality`. */
  readonly hashed?: <E>(equality: HashEquality<E>) => SetCollection<E>
  /** A new, empty `LinkedHashSet` with `equality`. */
  readonly linked?: <E>(equality: HashEquality<E>) => SequencedSet<E>
  /**
   * A new, empty `TreeSet` ordered by `order` (natural order when `undefined`); with
   * `descendingNatural`, natural order walked from the greatest member down.
   */
  readonly sorted?: <E>(
    order: Comparator<E> | undefined,
    descendingNatural: boolean,
  ) => SortedSet<E>
}

/** The maker `kind` of `makers`, or a `TypeError` naming `where` when it was not passed. */
export function maker<K extends keyof SetMakers>(
  makers: SetMakers | undefined,
  kind: K,
  where: string,
): NonNullable<SetMakers[K]> {
  const found = makers === undefined ? undefined : makers[kind]
  if (found === undefined) throw new TypeError(`${where}: this set cannot make a result set`)
  return found as NonNullable<SetMakers[K]>
}

/**
 * What the algorithms need from the set they are called on.
 *
 * @internal
 */
export interface SetAlgebraReceiver<E> {
  readonly size: number
  [Symbol.iterator](): Iterator<E>
  /** The stored member equal to `value` under the receiver's equality, or `NO_MEMBER`. */
  memberFor(value: E, method: string): E | typeof NO_MEMBER
  /** A new, empty, mutable set of the result kind; throws for a set that cannot make one. */
  newResult(method: string): SetCollection<E>
  /** The structure count for a fail-fast receiver, `-1` for one that iterates live. */
  structureMark(): number
  errorLabel(method: string): string
}

// ── The argument ──

/** The argument read by the native rules: its size, `has` and `keys`. @internal */
export interface SetRecord<E> {
  readonly set: object
  readonly size: number
  readonly has: (value: E) => unknown
  readonly keys: () => unknown
}

/**
 * Reads `other` as the native set methods do: an object or function; `size` read and converted
 * with ToNumber (a conversion error propagates), `NaN` refused, truncated, a negative size refused;
 * then `has`, then `keys`, each read once and required to be callable.
 *
 * Time: O(1) plus the getters.
 *
 * @throws TypeError for a primitive argument, a `NaN` size or a `has`/`keys` that is not callable.
 * @throws RangeError for a negative size.
 * @internal
 */
export function readSetRecord<E>(other: unknown, where: string): SetRecord<E> {
  if ((typeof other !== 'object' || other === null) && typeof other !== 'function') {
    throw new TypeError(`${where}: other is not an object (${describeValue(other)})`)
  }
  const record = other as { size?: unknown; has?: unknown; keys?: unknown }
  const rawSize = record.size
  // Unary plus is ToNumber: it throws for bigint and symbol, as the native methods do.
  const numeric = +(rawSize as number)
  if (Number.isNaN(numeric)) {
    throw new TypeError(`${where}: other.size is not a number (${describeValue(rawSize)})`)
  }
  const size = trunc(numeric)
  if (size < 0) throw new RangeError(`${where}: other.size must not be negative, but is ${size}`)
  const has = record.has
  if (typeof has !== 'function') {
    throw new TypeError(`${where}: other.has is not a function (${describeValue(has)})`)
  }
  const keys = record.keys
  if (typeof keys !== 'function') {
    throw new TypeError(`${where}: other.keys is not a function (${describeValue(keys)})`)
  }
  return {
    set: other as object,
    size,
    has: has as (value: E) => unknown,
    keys: keys as () => unknown,
  }
}

// ── Iterating the argument's keys ──

/** An open `other.keys()` iterator with its `next` read once. @internal */
export interface KeysIterator {
  readonly iterator: object
  readonly next: unknown
}

/** Returned by `step` when the iterator is done. @internal */
export const DONE: unique symbol = /*#__PURE__*/ Symbol('done')

/**
 * Calls `other.keys()` and reads its `next` once, as GetIteratorFromMethod does; the result need
 * not be iterable itself.
 *
 * @throws TypeError when `keys()` returns a non-object.
 * @internal
 */
export function openKeys<E>(record: SetRecord<E>, where: string): KeysIterator {
  const iterator = apply(record.keys, record.set, [])
  if ((typeof iterator !== 'object' || iterator === null) && typeof iterator !== 'function') {
    throw new TypeError(`${where}: other.keys() did not return an object`)
  }
  return { iterator: iterator as object, next: (iterator as { next?: unknown }).next }
}

/**
 * Takes one step: calls `next`, requires an object, reads `done`, then `value` only when not done.
 *
 * @throws TypeError when `next` is not callable or returns a non-object.
 * @internal
 */
export function step<E>(keys: KeysIterator, where: string): E | typeof DONE {
  const next = keys.next
  if (typeof next !== 'function') {
    throw new TypeError(`${where}: the iterator of other.keys() has no next method`)
  }
  const result = apply(next as () => unknown, keys.iterator, [])
  if ((typeof result !== 'object' || result === null) && typeof result !== 'function') {
    throw new TypeError(`${where}: the iterator of other.keys() returned a non-object`)
  }
  const record = result as { done?: unknown; value?: unknown }
  if (record.done) return DONE
  const value = record.value as E
  // The native methods store `-0` as `0` before any check.
  return (value as unknown) === 0 ? (0 as E) : value
}

/**
 * Closes the iterator after an early, normal exit, as IteratorClose does: a `return` that is
 * `undefined` or `null` is skipped; one that is not callable, or that returns a non-object, throws.
 *
 * @internal
 */
export function closeChecked(keys: KeysIterator, where: string): void {
  const iterator = keys.iterator as { return?: unknown }
  const close = iterator.return
  if (close === undefined || close === null) return
  if (typeof close !== 'function') {
    throw new TypeError(
      `${where}: the iterator of other.keys() has a return that is not a function`,
    )
  }
  const result = apply(close as () => unknown, iterator, [])
  if ((typeof result !== 'object' || result === null) && typeof result !== 'function') {
    throw new TypeError(`${where}: the iterator of other.keys() returned a non-object from return`)
  }
}

/**
 * Closes the iterator after an error: `return` is called when present and callable, and its result
 * and any error it throws are ignored, so the original error is the one that propagates.
 *
 * @internal
 */
export function closeQuietly(keys: KeysIterator): void {
  try {
    const iterator = keys.iterator as { return?: unknown }
    const close = iterator.return
    if (typeof close === 'function') apply(close as () => unknown, iterator, [])
  } catch {
    // The error that made the method stop is the one reported.
  }
}

// ── Checks after user calls ──

/** Calls `other.has(value)` and converts the result to a boolean. */
function callHas<E>(record: SetRecord<E>, value: E): boolean {
  return Boolean(apply(record.has, record.set, [value]))
}

/** Throws when a fail-fast receiver was changed by the user call that just returned. */
function checkMark<E>(receiver: SetAlgebraReceiver<E>, mark: number, method: string): void {
  if (mark >= 0 && receiver.structureMark() !== mark) {
    throw new ConcurrentModificationError(
      `${receiver.errorLabel(method)}: the set was changed during the call`,
    )
  }
}

/** Opens `other.keys()`, closing it again if the call changed a fail-fast receiver. */
function openChecked<E>(
  receiver: SetAlgebraReceiver<E>,
  record: SetRecord<E>,
  mark: number,
  method: string,
  where: string,
): KeysIterator {
  const keys = openKeys(record, where)
  try {
    checkMark(receiver, mark, method)
  } catch (error) {
    closeQuietly(keys)
    throw error
  }
  return keys
}

/** Adds every member of the receiver to `result` and returns them in order. */
function copyInto<E>(receiver: SetAlgebraReceiver<E>, result: SetCollection<E>): E[] {
  const values: E[] = []
  for (const member of receiver as Iterable<E>) {
    values.push(member)
    result.add(member)
  }
  return values
}

// ── The seven methods ──

/** `union`: the receiver's members, then each value of `other.keys()` not already present. @internal */
export function setUnion<E>(receiver: SetAlgebraReceiver<E>, other: unknown): SetCollection<E> {
  const method = 'union'
  const where = receiver.errorLabel(method)
  // Made first: a set that cannot make a result (an entry set) throws before reading `other`.
  const result = receiver.newResult(method)
  const record = readSetRecord<E>(other, where)
  const mark = receiver.structureMark()
  const keys = openChecked(receiver, record, mark, method, where)
  try {
    copyInto(receiver, result)
  } catch (error) {
    closeQuietly(keys)
    throw error
  }
  for (;;) {
    const next = step<E>(keys, where)
    if (next === DONE) {
      checkMark(receiver, mark, method)
      break
    }
    try {
      checkMark(receiver, mark, method)
      result.add(next)
    } catch (error) {
      closeQuietly(keys)
      throw error
    }
  }
  return result
}

/** `intersection`: the receiver's members that `other` has. @internal */
export function setIntersection<E>(
  receiver: SetAlgebraReceiver<E>,
  other: unknown,
): SetCollection<E> {
  const method = 'intersection'
  const where = receiver.errorLabel(method)
  // Made first: a set that cannot make a result (an entry set) throws before reading `other`.
  const result = receiver.newResult(method)
  const record = readSetRecord<E>(other, where)
  const mark = receiver.structureMark()
  if (receiver.size <= record.size) {
    for (const member of receiver as Iterable<E>) {
      const inOther = callHas(record, member)
      checkMark(receiver, mark, method)
      if (inOther) result.add(member)
    }
    return result
  }
  const keys = openChecked(receiver, record, mark, method, where)
  for (;;) {
    const next = step<E>(keys, where)
    if (next === DONE) {
      checkMark(receiver, mark, method)
      break
    }
    try {
      checkMark(receiver, mark, method)
      const member = receiver.memberFor(next, method)
      if (member !== NO_MEMBER) result.add(member)
    } catch (error) {
      closeQuietly(keys)
      throw error
    }
  }
  return result
}

/** `difference`: the receiver's members that `other` does not have. @internal */
export function setDifference<E>(
  receiver: SetAlgebraReceiver<E>,
  other: unknown,
): SetCollection<E> {
  const method = 'difference'
  const where = receiver.errorLabel(method)
  // Made first: a set that cannot make a result (an entry set) throws before reading `other`.
  const result = receiver.newResult(method)
  const record = readSetRecord<E>(other, where)
  const mark = receiver.structureMark()
  const values = copyInto(receiver, result)
  if (receiver.size <= record.size) {
    for (const value of values) {
      const inOther = callHas(record, value)
      checkMark(receiver, mark, method)
      if (inOther) result.delete(value)
    }
    return result
  }
  const keys = openChecked(receiver, record, mark, method, where)
  for (;;) {
    const next = step<E>(keys, where)
    if (next === DONE) {
      checkMark(receiver, mark, method)
      break
    }
    try {
      checkMark(receiver, mark, method)
      result.delete(next)
    } catch (error) {
      closeQuietly(keys)
      throw error
    }
  }
  return result
}

/** `symmetricDifference`: the values in exactly one of the receiver and `other`. @internal */
export function setSymmetricDifference<E>(
  receiver: SetAlgebraReceiver<E>,
  other: unknown,
): SetCollection<E> {
  const method = 'symmetricDifference'
  const where = receiver.errorLabel(method)
  // Made first: a set that cannot make a result (an entry set) throws before reading `other`.
  const result = receiver.newResult(method)
  const record = readSetRecord<E>(other, where)
  const mark = receiver.structureMark()
  const keys = openChecked(receiver, record, mark, method, where)
  try {
    copyInto(receiver, result)
  } catch (error) {
    closeQuietly(keys)
    throw error
  }
  for (;;) {
    const next = step<E>(keys, where)
    if (next === DONE) {
      checkMark(receiver, mark, method)
      break
    }
    try {
      checkMark(receiver, mark, method)
      if (receiver.memberFor(next, method) !== NO_MEMBER) result.delete(next)
      else if (!result.has(next)) result.add(next)
    } catch (error) {
      closeQuietly(keys)
      throw error
    }
  }
  return result
}

/** `isSubsetOf`: whether `other` has every member of the receiver. @internal */
export function setIsSubsetOf<E>(receiver: SetAlgebraReceiver<E>, other: unknown): boolean {
  const method = 'isSubsetOf'
  const record = readSetRecord<E>(other, receiver.errorLabel(method))
  const mark = receiver.structureMark()
  if (receiver.size > record.size) return false
  for (const member of receiver as Iterable<E>) {
    const inOther = callHas(record, member)
    checkMark(receiver, mark, method)
    if (!inOther) return false
  }
  return true
}

/** `isSupersetOf`: whether the receiver has every value of `other.keys()`. @internal */
export function setIsSupersetOf<E>(receiver: SetAlgebraReceiver<E>, other: unknown): boolean {
  const method = 'isSupersetOf'
  const where = receiver.errorLabel(method)
  const record = readSetRecord<E>(other, where)
  const mark = receiver.structureMark()
  if (receiver.size < record.size) return false
  const keys = openChecked(receiver, record, mark, method, where)
  for (;;) {
    const next = step<E>(keys, where)
    if (next === DONE) {
      checkMark(receiver, mark, method)
      return true
    }
    let found: boolean
    try {
      checkMark(receiver, mark, method)
      found = receiver.memberFor(next, method) !== NO_MEMBER
    } catch (error) {
      closeQuietly(keys)
      throw error
    }
    if (!found) {
      closeChecked(keys, where)
      checkMark(receiver, mark, method)
      return false
    }
  }
}

/** `isDisjointFrom`: whether the receiver and `other` share no value. @internal */
export function setIsDisjointFrom<E>(receiver: SetAlgebraReceiver<E>, other: unknown): boolean {
  const method = 'isDisjointFrom'
  const where = receiver.errorLabel(method)
  const record = readSetRecord<E>(other, where)
  const mark = receiver.structureMark()
  if (receiver.size <= record.size) {
    for (const member of receiver as Iterable<E>) {
      const inOther = callHas(record, member)
      checkMark(receiver, mark, method)
      if (inOther) return false
    }
    return true
  }
  const keys = openChecked(receiver, record, mark, method, where)
  for (;;) {
    const next = step<E>(keys, where)
    if (next === DONE) {
      checkMark(receiver, mark, method)
      return true
    }
    let found: boolean
    try {
      checkMark(receiver, mark, method)
      found = receiver.memberFor(next, method) !== NO_MEMBER
    } catch (error) {
      closeQuietly(keys)
      throw error
    }
    if (found) {
      closeChecked(keys, where)
      checkMark(receiver, mark, method)
      return false
    }
  }
}
