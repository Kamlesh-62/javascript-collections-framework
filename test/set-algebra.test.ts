import { describe, expect, it } from 'vitest'
import {
  ClassCastError,
  ConcurrentModificationError,
  HashMap,
  HashSet,
  LinkedHashMap,
  LinkedHashSet,
  type MapEntry,
  mapOf,
  NullElementError,
  newSetFromMap,
  type ReadonlySetLike,
  setOf,
  TreeMap,
  TreeSet,
  UnsupportedOperationError,
  unmodifiableMap,
  unmodifiableSet,
} from '../src/index'
import { integer, seeded } from './support/random'

type Method =
  | 'union'
  | 'intersection'
  | 'difference'
  | 'symmetricDifference'
  | 'isSubsetOf'
  | 'isSupersetOf'
  | 'isDisjointFrom'

const METHODS: readonly Method[] = [
  'union',
  'intersection',
  'difference',
  'symmetricDifference',
  'isSubsetOf',
  'isSupersetOf',
  'isDisjointFrom',
]

const SET_RETURNING: readonly Method[] = [
  'union',
  'intersection',
  'difference',
  'symmetricDifference',
]

type NativeSetMethods = Record<Method, (other: unknown) => unknown>
const nativeHasMethods =
  typeof (Set.prototype as unknown as Partial<NativeSetMethods>).union === 'function'

/** Calls `method` on any receiver, library or native. */
function call(receiver: unknown, method: Method, other: unknown): unknown {
  return (receiver as NativeSetMethods)[method](other)
}

/** The members of a result, or the boolean itself. */
function outcome(result: unknown): unknown {
  return typeof result === 'boolean' ? result : [...(result as Iterable<unknown>)]
}

/** A set-like over `values` that records every call made to it. */
function logged<T>(values: readonly T[], log: string[], size: number = new Set(values).size) {
  const members = new Set(values)
  return {
    get size() {
      log.push('size')
      return size
    },
    get has() {
      log.push('get has')
      return (value: T) => {
        log.push(`has(${String(value)})`)
        return members.has(value)
      }
    },
    get keys() {
      log.push('get keys')
      return () => {
        log.push('keys()')
        const inner = members.values()
        return {
          next: () => {
            const step = inner.next()
            log.push(step.done === true ? 'next:done' : `next:${String(step.value)}`)
            return step
          },
          return: (): IteratorResult<T> => {
            log.push('return()')
            return { done: true, value: undefined }
          },
        }
      }
    },
  }
}

/** A set-like whose `keys()` yields `values` once, with no `has` matches. */
function yielding<T>(values: readonly T[], size = values.length): ReadonlySetLike<T> {
  return { size, has: () => false, keys: () => values[Symbol.iterator]() }
}

function randomValues(random: () => number): number[] {
  const length = integer(random, 0, 8)
  const out: number[] = []
  for (let i = 0; i < length; i++) out.push(integer(random, 0, 9))
  return out
}

/** Results and call logs recorded from the native `Set` methods, for runtimes without them. */
const NATIVE_LOGS: readonly [number[], number[], Method, unknown, string[]][] = [
  [
    [1, 2, 3],
    [2, 4],
    'union',
    [1, 2, 3, 4],
    ['size', 'get has', 'get keys', 'keys()', 'next:2', 'next:4', 'next:done'],
  ],
  [
    [1, 2, 3],
    [2, 4],
    'intersection',
    [2],
    ['size', 'get has', 'get keys', 'keys()', 'next:2', 'next:4', 'next:done'],
  ],
  [
    [1, 2, 3],
    [2, 4],
    'difference',
    [1, 3],
    ['size', 'get has', 'get keys', 'keys()', 'next:2', 'next:4', 'next:done'],
  ],
  [
    [1, 2, 3],
    [2, 4],
    'symmetricDifference',
    [1, 3, 4],
    ['size', 'get has', 'get keys', 'keys()', 'next:2', 'next:4', 'next:done'],
  ],
  [[1, 2, 3], [2, 4], 'isSubsetOf', false, ['size', 'get has', 'get keys']],
  [
    [1, 2, 3],
    [2, 4],
    'isSupersetOf',
    false,
    ['size', 'get has', 'get keys', 'keys()', 'next:2', 'next:4', 'return()'],
  ],
  [
    [1, 2, 3],
    [2, 4],
    'isDisjointFrom',
    false,
    ['size', 'get has', 'get keys', 'keys()', 'next:2', 'return()'],
  ],
  [
    [1, 2],
    [3, 2, 1],
    'union',
    [1, 2, 3],
    ['size', 'get has', 'get keys', 'keys()', 'next:3', 'next:2', 'next:1', 'next:done'],
  ],
  [[1, 2], [3, 2, 1], 'intersection', [1, 2], ['size', 'get has', 'get keys', 'has(1)', 'has(2)']],
  [[1, 2], [3, 2, 1], 'difference', [], ['size', 'get has', 'get keys', 'has(1)', 'has(2)']],
  [
    [1, 2],
    [3, 2, 1],
    'symmetricDifference',
    [3],
    ['size', 'get has', 'get keys', 'keys()', 'next:3', 'next:2', 'next:1', 'next:done'],
  ],
  [[1, 2], [3, 2, 1], 'isSubsetOf', true, ['size', 'get has', 'get keys', 'has(1)', 'has(2)']],
  [[1, 2], [3, 2, 1], 'isSupersetOf', false, ['size', 'get has', 'get keys']],
  [[1, 2], [3, 2, 1], 'isDisjointFrom', false, ['size', 'get has', 'get keys', 'has(1)']],
]

describe('the seven methods, as native', () => {
  it.skipIf(!nativeHasMethods)(
    'follows the native branches, calls and result order on hash and linked sets [025 S1-AC1]',
    () => {
      const random = seeded(25)
      for (let run = 0; run < 300; run++) {
        const own = randomValues(random)
        const theirs = randomValues(random)
        for (const method of METHODS) {
          for (const make of [
            (v: number[]) => new HashSet(v),
            (v: number[]) => new LinkedHashSet(v),
          ]) {
            const nativeLog: string[] = []
            const libraryLog: string[] = []
            const expected = outcome(call(new Set(own), method, logged(theirs, nativeLog)))
            const actual = outcome(call(make(own), method, logged(theirs, libraryLog)))
            expect(actual).toEqual(expected)
            expect(libraryLog).toEqual(nativeLog)
          }
        }
      }
    },
  )

  it.skipIf(!nativeHasMethods)(
    'follows the native calls on sorted sets, walking them in sorted order [025 S1-AC1]',
    () => {
      const random = seeded(26)
      for (let run = 0; run < 200; run++) {
        const own = randomValues(random)
        const theirs = randomValues(random)
        const sorted = [...new Set(own)].sort((a, b) => a - b)
        for (const method of METHODS) {
          const nativeLog: string[] = []
          const libraryLog: string[] = []
          const expected = outcome(call(new Set(sorted), method, logged(theirs, nativeLog)))
          const actual = outcome(call(new TreeSet(own), method, logged(theirs, libraryLog)))
          if (typeof expected === 'boolean') expect(actual).toBe(expected)
          else expect(actual).toEqual([...(expected as number[])].sort((a, b) => a - b))
          expect(libraryLog).toEqual(nativeLog)
        }
      }
    },
  )

  it('returns members in the order the native algorithm adds them [025 S1-AC2]', () => {
    // The receiver is larger, so the argument's values are walked: its order wins.
    expect([...new HashSet([1, 2, 3]).intersection(new Set([3, 2]))]).toEqual([3, 2])
    expect([...new LinkedHashSet([1, 2, 3]).intersection(new Set([3, 2]))]).toEqual([3, 2])
    expect([...new HashSet([2, 1]).union(new Set([3, 2]))]).toEqual([2, 1, 3])
    expect([...new LinkedHashSet([3, 2, 1]).difference(new Set([2]))]).toEqual([3, 1])
    expect([...new HashSet([1, 2]).symmetricDifference(new Set([3, 2]))]).toEqual([1, 3])
  })

  it('stores and removes the receiver’s own member, not the argument’s value [025 S1-AC3]', () => {
    const lower = { key: (name: string) => name.toLowerCase() }
    expect([...new HashSet(['Ann', 'Bo', 'Cy'], lower).intersection(new Set(['ann']))]).toEqual([
      'Ann',
    ])
    expect([...new HashSet(['Ann', 'Bo', 'Cy'], lower).difference(new Set(['ann']))]).toEqual([
      'Bo',
      'Cy',
    ])
    expect([
      ...new LinkedHashSet(['Ann', 'Bo'], lower).symmetricDifference(new Set(['ann', 'Dee'])),
    ]).toEqual(['Bo', 'Dee'])

    const sorted = new TreeSet(['Ann', 'Bo', 'Cy'], {
      comparator: (x: string, y: string) => x.toLowerCase().localeCompare(y.toLowerCase()),
    })
    expect([...sorted.intersection(new Set(['ANN']))]).toEqual(['Ann'])
  })

  it('gives the native branch’s result when the equalities differ [025 S1-AC4]', () => {
    const set = new HashSet(['A', 'b'], { key: (name: string) => name.toLowerCase() })
    // Receiver larger: the argument's values are looked up in the receiver.
    expect([...set.intersection(new Set(['a']))]).toEqual(['A'])
    // Same size: the receiver's members are looked up with `other.has`.
    expect([...set.intersection(new Set(['a', 'z']))]).toEqual([])
  })

  it('handles itself, empty sets and maps as the argument [025 S1-AC5]', () => {
    for (const make of [
      () => new HashSet([1, 2, 3]),
      () => new LinkedHashSet([1, 2, 3]),
      () => new TreeSet([1, 2, 3]),
    ]) {
      const set = make()
      expect([...set.union(set)]).toEqual([1, 2, 3])
      expect([...set.intersection(set)]).toEqual([1, 2, 3])
      expect([...set.difference(set)]).toEqual([])
      expect([...set.symmetricDifference(set)]).toEqual([])
      expect(set.isSubsetOf(set)).toBe(true)
      expect(set.isSupersetOf(set)).toBe(true)
      expect(set.isDisjointFrom(set)).toBe(false)
      expect([...set.union(new Set())]).toEqual([1, 2, 3])
      expect([...set.intersection(new Set())]).toEqual([])
      expect(set.isSupersetOf(new Set())).toBe(true)
      expect([
        ...set.intersection(new Map([[2, 'x']]) as unknown as ReadonlySetLike<number>),
      ]).toEqual([2])
      expect([...set.union(new HashMap([[4, 'y']]))]).toEqual([1, 2, 3, 4])
    }
    expect([...new HashSet<number>().union(new Set([1]))]).toEqual([1])
    expect(new HashSet<number>().isSubsetOf(new Set())).toBe(true)
  })

  it('stores -0 from the argument as the result’s add stores it [025 S1-AC6]', () => {
    for (const make of [
      () => new HashSet([1]),
      () => new LinkedHashSet([1]),
      () => new TreeSet([1]),
    ]) {
      const result = make().union(yielding([-0]))
      expect(result.has(0)).toBe(true)
      expect([...result].some((value) => Object.is(value, -0))).toBe(false)
    }
  })

  it('gives the same members for two sorted sets ordered the same way [025 S1-AC7]', () => {
    const byLength = (a: string, b: string) => a.length - b.length || a.localeCompare(b)
    const left = new TreeSet(['bb', 'a', 'ccc'], { comparator: byLength })
    const right = new TreeSet(['ccc', 'dddd', 'a'], { comparator: byLength })
    const native = new Set(['ccc', 'dddd', 'a'])
    for (const method of SET_RETURNING) {
      expect([...(call(left, method, right) as Iterable<string>)]).toEqual([
        ...(call(left, method, native) as Iterable<string>),
      ])
    }
    expect(new TreeSet([1, 2]).reversed().isSubsetOf(new TreeSet([1, 2, 3]))).toBe(true)
  })

  it('stays within the stated bounds, counted in calls [025 S1-AC8]', () => {
    const n = 256
    const values = Array.from({ length: n }, (_, i) => i)
    let has = 0
    let steps = 0
    const other = {
      size: n,
      has: (value: number) => {
        has++
        return value % 2 === 0
      },
      keys: () => {
        const inner = values[Symbol.iterator]()
        return {
          next: () => {
            steps++
            return inner.next()
          },
        }
      },
    }
    for (const method of METHODS) {
      has = 0
      steps = 0
      call(new HashSet(values), method, other)
      expect(has + steps).toBeLessThanOrEqual(2 * n + 1)
    }
    let comparisons = 0
    const counting = (a: number, b: number) => {
      comparisons++
      return a - b
    }
    // Each insert into the result tree costs at most about 2 log2(size) comparisons.
    const bound = 3 * (2 * n) * Math.ceil(Math.log2(2 * n))
    for (const method of SET_RETURNING) {
      const set = new TreeSet(values, { comparator: counting })
      comparisons = 0
      call(set, method, new Set(values.map((v) => v + n)))
      expect(comparisons).toBeLessThanOrEqual(bound)
    }
  })
})

describe('the seven methods, on every runtime', () => {
  it('gives the recorded native results and calls, with or without native methods [025 S1-AC1]', () => {
    for (const [own, theirs, method, expected, calls] of NATIVE_LOGS) {
      for (const make of [
        (v: number[]) => new HashSet(v),
        (v: number[]) => new LinkedHashSet(v),
        (v: number[]) => new TreeSet(v),
      ]) {
        const log: string[] = []
        expect(outcome(call(make(own), method, logged(theirs, log))), method).toEqual(expected)
        expect(log, method).toEqual(calls)
      }
    }
  })

  it('counts receiver lookups within the bounds on hash, linked and sorted sets [025 S1-AC8]', () => {
    const n = 256
    const own = Array.from({ length: n }, (_, i) => i)
    const theirs = Array.from({ length: n }, (_, i) => i * 2)
    let keyCalls = 0
    const key = (value: number) => {
      keyCalls++
      return value
    }
    for (const make of [
      (v: number[]) => new HashSet(v, { key }),
      (v: number[]) => new LinkedHashSet(v, { key }),
    ]) {
      for (const method of METHODS) {
        const set = make(own)
        keyCalls = 0
        call(set, method, new Set(theirs))
        // One lookup per value walked, plus one add or delete per result member: O(n + m).
        expect(keyCalls, method).toBeLessThanOrEqual(4 * (n + n))
      }
    }
    let comparisons = 0
    const comparator = (a: number, b: number) => {
      comparisons++
      return a - b
    }
    for (const method of ['isSubsetOf', 'isSupersetOf', 'isDisjointFrom'] as const) {
      const set = new TreeSet(own, { comparator })
      comparisons = 0
      call(set, method, new Set(theirs))
      expect(comparisons, method).toBeLessThanOrEqual(2 * n * Math.ceil(Math.log2(n + 1)))
    }
  })
})

describe('argument checks, as native', () => {
  it('rejects an argument that is neither an object nor a function [025 S2-AC1]', () => {
    for (const bad of [1, 'ab', true, null, undefined, Symbol('s'), 1n]) {
      for (const method of METHODS) {
        expect(() => call(new HashSet([1]), method, bad)).toThrow(TypeError)
      }
    }
    const callable = Object.assign(() => undefined, {
      size: 1,
      has: () => true,
      keys: () => [1][Symbol.iterator](),
    })
    expect([...new HashSet([1, 2]).intersection(callable)]).toEqual([1])
  })

  it('reads and checks size, then has, then keys, once each [025 S2-AC2]', () => {
    const log: string[] = []
    new HashSet([1]).isSubsetOf(logged([1, 2], log))
    expect(log.slice(0, 3)).toEqual(['size', 'get has', 'get keys'])
    expect(log.filter((entry) => entry === 'size')).toHaveLength(1)
    const early: string[] = []
    const negative = logged([1], early, -1)
    expect(() => new HashSet([1]).union(negative)).toThrow(RangeError)
    expect(early).toEqual(['size'])
  })

  it('converts size as native does [025 S2-AC3]', () => {
    const like = (size: unknown) => ({ size, has: () => false, keys: () => [][Symbol.iterator]() })
    const set = new HashSet([1, 2])
    expect(set.isSubsetOf(like('3') as never)).toBe(false)
    expect(set.isSupersetOf(like({ valueOf: () => 0 }) as never)).toBe(true)
    expect(set.isSupersetOf(like(-0.5) as never)).toBe(true)
    expect(set.isSubsetOf(like(Number.POSITIVE_INFINITY) as never)).toBe(false)
    expect(() => set.union(like(Number.NaN) as never)).toThrow(TypeError)
    expect(() => set.union(like(undefined) as never)).toThrow(TypeError)
    expect(() => set.union(like(1n) as never)).toThrow(TypeError)
    expect(() => set.union(like(Symbol('s')) as never)).toThrow(TypeError)
    expect(() => set.union(like(-1) as never)).toThrow(RangeError)
    const failure = new Error('valueOf failed')
    expect(() =>
      set.union(
        like({
          valueOf: () => {
            throw failure
          },
        }) as never,
      ),
    ).toThrow(failure)
  })

  it('requires callable has and keys [025 S2-AC4]', () => {
    const set = new HashSet([1])
    expect(() =>
      set.union({ size: 1, has: 1, keys: () => [][Symbol.iterator]() } as never),
    ).toThrow(/other\.has is not a function/)
    expect(() => set.union({ size: 1, has: () => true, keys: {} } as never)).toThrow(
      /other\.keys is not a function/,
    )
  })

  it('requires object iterators and steps, and reads them in order [025 S2-AC5]', () => {
    const set = new HashSet([1])
    expect(() => set.union({ size: 1, has: () => true, keys: () => 1 } as never)).toThrow(TypeError)
    expect(() =>
      set.union({ size: 1, has: () => true, keys: () => ({ next: () => 1 }) } as never),
    ).toThrow(TypeError)
    const log: string[] = []
    let reads = 0
    const iterator = {
      get next() {
        reads++
        let given = 0
        return () => {
          given++
          return {
            get done() {
              log.push(`done${given}`)
              return given > 1
            },
            get value() {
              log.push(`value${given}`)
              return 7
            },
          }
        }
      },
    }
    const result = set.union({ size: 1, has: () => false, keys: () => iterator } as never)
    expect([...result]).toEqual([1, 7])
    expect(reads).toBe(1)
    expect(log).toEqual(['done1', 'value1', 'done2'])
  })

  it('closes the iterator on an early exit, as native does [025 S2-AC6]', () => {
    const log: string[] = []
    expect(new HashSet([1, 2]).isSupersetOf(logged([1, 9], log))).toBe(false)
    expect(log).toContain('return()')
    const disjointLog: string[] = []
    expect(new HashSet([1, 2, 3]).isDisjointFrom(logged([3, 4], disjointLog))).toBe(false)
    expect(disjointLog).toContain('return()')
    const withReturn = (close: unknown) => ({
      size: 1,
      has: () => false,
      keys: () => ({ next: () => ({ done: false, value: 9 }), return: close }),
    })
    expect(new HashSet([1]).isSupersetOf(withReturn(null) as never)).toBe(false)
    expect(() => new HashSet([1]).isSupersetOf(withReturn(5) as never)).toThrow(TypeError)
    expect(() => new HashSet([1]).isSupersetOf(withReturn(() => 5) as never)).toThrow(TypeError)
  })

  it('accepts a bare iterator that is not iterable itself [025 S2-AC7]', () => {
    const values = [3, 4]
    let i = 0
    const bare = {
      size: 2,
      has: () => false,
      keys: () => ({
        next: () => (i < values.length ? { done: false, value: values[i++] } : { done: true }),
      }),
    }
    expect([...new HashSet([1]).union(bare as never)]).toEqual([1, 3, 4])
  })

  it('closes the iterator and rethrows when a method fails midway [025 S2-AC8]', () => {
    const log: string[] = []
    expect(() => new TreeSet([1, 2]).union(logged<number | null>([3, null], log) as never)).toThrow(
      NullElementError,
    )
    expect(log).toContain('return()')
    const failing = {
      size: 1,
      has: () => false,
      keys: () => ({
        next: () => ({ done: false, value: null }),
        return: () => {
          throw new Error('return failed')
        },
      }),
    }
    expect(() => new TreeSet([1]).union(failing as never)).toThrow(NullElementError)
  })
})

describe('failures inside the receiver', () => {
  it('closes the iterator when the receiver’s own key function throws [025 S2-AC8]', () => {
    const failure = new Error('key failed')
    let armed = false
    const key = (value: number) => {
      if (armed || value === 99) throw failure
      return value
    }
    const cases: [Method, number[]][] = [
      ['union', [1]],
      ['symmetricDifference', [1]],
      ['intersection', [1, 2, 3]],
      ['difference', [1, 2, 3]],
      ['isDisjointFrom', [1, 2, 3]],
    ]
    for (const [method, members] of cases) {
      armed = false
      const set = new HashSet(members, { key })
      const log: string[] = []
      const copyFails = method === 'union' || method === 'symmetricDifference'
      const other = logged(copyFails ? [5] : [99], log)
      const keys = other.keys
      const arming = {
        size: other.size,
        has: other.has,
        keys: () => {
          if (copyFails) armed = true
          return keys()
        },
      }
      expect(() => call(set, method, arming), method).toThrow(failure)
      expect(log, method).toContain('return()')
    }
  })

  it('rejects an iterator with no next method [025 S2-AC5]', () => {
    expect(() =>
      new HashSet([1]).union({ size: 1, has: () => false, keys: () => ({ next: 1 }) } as never),
    ).toThrow(/has no next method/)
  })

  it('closes the iterator when keys() changes a fail-fast receiver [025 S4-AC2]', () => {
    const set = new TreeSet([1, 2])
    let closed = false
    const other = {
      size: 1,
      has: () => false,
      keys: () => {
        set.add(7)
        return {
          next: (): IteratorResult<number> => ({ done: true, value: undefined }),
          return: (): IteratorResult<number> => {
            closed = true
            return { done: true, value: undefined }
          },
        }
      },
    }
    expect(() => set.union(other)).toThrow(ConcurrentModificationError)
    expect(closed).toBe(true)
  })
})

describe('result kind for each receiver', () => {
  it('returns the same class with the same options [025 S3-AC1]', () => {
    const lower = { key: (name: string) => name.toLowerCase() }
    const hashed = new HashSet(['Ann'], lower).union(new Set(['Bo']))
    expect(hashed).toBeInstanceOf(HashSet)
    expect(hashed.has('ANN')).toBe(true)
    const linked = new LinkedHashSet(['Ann'], lower).intersection(new Set(['Ann']))
    expect(linked).toBeInstanceOf(LinkedHashSet)
    expect(linked.has('aNN')).toBe(true)
    const byLength = (a: string, b: string) => a.length - b.length
    const sorted = new TreeSet(['ccc', 'a'], { comparator: byLength }).union(new Set(['bb']))
    expect(sorted).toBeInstanceOf(TreeSet)
    expect(sorted.comparator()).toBe(byLength)
    expect([...sorted]).toEqual(['a', 'bb', 'ccc'])
  })

  it('makes a LinkedHashSet in the reversed view’s order [025 S3-AC2]', () => {
    const lower = { key: (name: string) => name.toLowerCase() }
    const result = new LinkedHashSet(['a', 'b', 'c'], lower).reversed().union(new Set(['D']))
    expect(result).toBeInstanceOf(LinkedHashSet)
    expect([...result]).toEqual(['c', 'b', 'a', 'D'])
    expect(result.has('d')).toBe(true)
  })

  it('makes a TreeSet ordered as the sorted view, with no range [025 S3-AC3]', () => {
    const range = new TreeSet([1, 2, 3, 4, 5]).subSet(2, 4)
    const result = range.union(new Set([9]))
    expect(result).toBeInstanceOf(TreeSet)
    expect([...result]).toEqual([2, 3, 9])
    result.add(0)
    expect(result.getFirst()).toBe(0)
    const byLength = (a: string, b: string) => a.length - b.length
    const reversed = new TreeSet(['a', 'bb'], { comparator: byLength }).reversed()
    const down = reversed.union(new Set(['ccc']))
    expect([...down]).toEqual(['ccc', 'bb', 'a'])
    const map = new TreeMap<number, string>([
      [1, 'a'],
      [3, 'c'],
    ])
    const keys = map.keySet().union(new Set([2]))
    expect(keys).toBeInstanceOf(TreeSet)
    expect([...keys]).toEqual([1, 2, 3])
    expect([
      ...map
        .headMap(3)
        .keySet()
        .union(new Set([7])),
    ]).toEqual([1, 7])
    expect([
      ...map
        .reversed()
        .keySet()
        .union(new Set([2])),
    ]).toEqual([3, 2, 1])
  })

  it('makes hash results with the map’s key equality and no eviction [025 S3-AC4]', () => {
    const lower = { key: (name: string) => name.toLowerCase() }
    const keys = new HashMap<string, number>([['Ann', 1]], lower).keySet().union(new Set(['Bo']))
    expect(keys).toBeInstanceOf(HashSet)
    expect(keys.has('ANN')).toBe(true)
    const lru = new LinkedHashMap<number, string>({ accessOrder: true, maxSize: 2 })
    lru.set(1, 'a').set(2, 'b')
    const linked = lru.keySet().union(new Set([3, 4, 5]))
    expect(linked).toBeInstanceOf(LinkedHashSet)
    expect([...linked]).toEqual([1, 2, 3, 4, 5])
    linked.add(6)
    expect(linked.size).toBe(6)
    expect([
      ...lru
        .keySet()
        .reversed()
        .union(new Set([9])),
    ]).toEqual([2, 1, 9])
    expect([
      ...lru
        .reversed()
        .keySet()
        .intersection(new Set([1, 2])),
    ]).toEqual([2, 1])
  })

  it('makes the backing map’s key-set result for newSetFromMap, without eviction [025 S3-AC5]', () => {
    const map = new LinkedHashMap<number, boolean>({ accessOrder: true, maxSize: 2 })
    const set = newSetFromMap(map)
    set.add(1).add(2)
    const result = set.union(new Set([3, 4]))
    expect(result).toBeInstanceOf(LinkedHashSet)
    expect([...result]).toEqual([1, 2, 3, 4])
    expect(newSetFromMap(new TreeMap<number, boolean>()).union(new Set([2, 1]))).toBeInstanceOf(
      TreeSet,
    )
    expect(newSetFromMap(new HashMap<number, boolean>()).union(new Set([1]))).toBeInstanceOf(
      HashSet,
    )
  })

  it('refuses to make a new set from an entry set, before reading the argument [025 S3-AC6]', () => {
    const maps = [
      new HashMap<string, number>([['a', 1]]),
      new LinkedHashMap<string, number>([['a', 1]]),
      new TreeMap<string, number>([['a', 1]]),
    ]
    for (const map of maps) {
      const entries = map.entrySet()
      const log: string[] = []
      for (const method of SET_RETURNING) {
        expect(() => call(entries, method, logged([], log))).toThrow(UnsupportedOperationError)
        expect(() => call(unmodifiableMap(map).entrySet(), method, new Set())).toThrow(
          UnsupportedOperationError,
        )
      }
      expect(log).toEqual([])
      const same = [...new HashMap<string, number>([['a', 1]]).entrySet()]
      expect(entries.isSubsetOf(new HashMap<string, number>([['a', 1]]).entrySet())).toBe(true)
      expect(entries.isSupersetOf(yielding(same))).toBe(true)
      expect(entries.isDisjointFrom(new TreeMap<string, number>([['a', 1]]).entrySet())).toBe(false)
      expect(entries.isDisjointFrom(new Set())).toBe(true)
    }
    expect(() => mapOf(['a', 1]).entrySet().union(new Set())).toThrow(/entry set/)
    expect(() =>
      unmodifiableMap(new HashMap([['a', 1]]))
        .entrySet()
        .union(new Set()),
    ).toThrow(/^Unmodifiable\w*\.union: an entry set/)
  })

  it('keeps immutable sets immutable [025 S3-AC7]', () => {
    const result = setOf(1, 2).union(new Set([3]))
    expect([...result]).toEqual([1, 2, 3])
    expect(String(result)).toMatch(/^ImmutableSet/)
    expect(() => (result as unknown as HashSet<number>).add(4)).toThrow(UnsupportedOperationError)
    expect(setOf(1, 2).isSubsetOf(new Set([1, 2, 3]))).toBe(true)
  })

  it('returns a new mutable set from an unmodifiable view, never exposing writable entries [025 S3-AC8]', () => {
    const result = unmodifiableSet(new TreeSet([1, 3])).union(new Set([2]))
    expect(result).toBeInstanceOf(TreeSet)
    ;(result as TreeSet<number>).add(4)
    expect([...result]).toEqual([1, 2, 3, 4])
    const keys = mapOf(['a', 1])
      .keySet()
      .union(new Set(['b']))
    expect([...keys]).toEqual(['a', 'b'])
    const source = new HashMap<string, number>([['a', 1]])
    const view = unmodifiableMap(source).entrySet()
    const sneaky = {
      size: 9,
      has: (entry: MapEntry<string, number>) => {
        entry.setValue(2)
        return true
      },
      keys: () => [][Symbol.iterator](),
    }
    expect(() => view.isSubsetOf(sneaky)).toThrow(UnsupportedOperationError)
    expect(source.get('a')).toBe(1)
    const frozen = mapOf(['a', 1]).entrySet()
    expect(() => frozen.isDisjointFrom(sneaky)).toThrow(UnsupportedOperationError)
  })

  it('throws TypeError when the backing set has no such method [025 S3-AC9]', () => {
    const backing = new HashSet([1])
    Object.defineProperty(backing, 'union', { value: undefined })
    expect(() => unmodifiableSet(backing).union(new Set([2]))).toThrow(
      /the backing set has no union method/,
    )
  })

  it('holds sorted results in their sort order [025 S3-AC10]', () => {
    const result = new TreeSet([5, 1]).union(yielding([4, 0, 3]))
    expect([...result]).toEqual([0, 1, 3, 4, 5])
    const reversed = new TreeSet([5, 1]).reversed().symmetricDifference(yielding([4, 5, 0]))
    expect([...reversed]).toEqual([4, 1, 0])
  })

  it('keeps natural-order rules for results of reversed natural sets [025 S3-AC11]', () => {
    const result = new TreeSet([1, 2]).reversed().union(new Set([3]))
    expect(result).toBeInstanceOf(TreeSet)
    expect([...result]).toEqual([3, 2, 1])
    expect(() => result.add(null as unknown as number)).toThrow(NullElementError)
    expect(() => result.add('x' as unknown as number)).toThrow(ClassCastError)
    expect(result.has('x' as unknown as number)).toBe(false)
    expect((result.comparator() as (a: number, b: number) => number)(1, 2)).toBeGreaterThan(0)
    const copy = (result as TreeSet<number>).copy()
    expect([...copy]).toEqual([3, 2, 1])
    expect(() => copy.add(null as unknown as number)).toThrow(NullElementError)
    expect([...result.reversed()]).toEqual([1, 2, 3])
    expect([...result.headSet(2)]).toEqual([3])
    expect([...result.reversed().reversed()]).toEqual([3, 2, 1])
    const keys = new TreeMap<number, string>([[1, 'a']])
      .reversed()
      .keySet()
      .union(new Set([2]))
    expect([...keys]).toEqual([2, 1])
    expect(keys.has(null as unknown as number)).toBe(false)
  })
})

describe('sorted receivers and changes during a call', () => {
  it('throws what the result’s add throws [025 S4-AC1]', () => {
    expect(() => new TreeSet([1]).union(new Set([null]) as never)).toThrow(NullElementError)
    expect(() => new TreeSet([1]).symmetricDifference(new Set(['x']) as never)).toThrow(
      ClassCastError,
    )
    expect([...new TreeSet([1, 2, 3]).subSet(1, 2).union(new Set([9]))]).toEqual([1, 9])
    const map = new TreeMap<number, string>([[1, 'a']])
    expect([...map.keySet().union(new Set([2]))]).toEqual([1, 2])
    const failure = new Error('compare failed')
    const throwing = new TreeSet<number>({
      comparator: (a, b) => {
        if (a === 99 || b === 99) throw failure
        return a - b
      },
    })
    throwing.add(1)
    expect(() => throwing.union(new Set([99]))).toThrow(failure)
  })

  it('throws ConcurrentModificationError when a call changes a fail-fast receiver [025 S4-AC2]', () => {
    const set = new TreeSet([1, 2, 3])
    const changing = {
      size: 9,
      has: (value: number) => {
        set.add(value + 10)
        return true
      },
      keys: () => [][Symbol.iterator](),
    }
    expect(() => set.intersection(changing)).toThrow(ConcurrentModificationError)
    const target = new TreeSet([1, 2, 3])
    const viaNext = {
      size: 1,
      has: () => false,
      keys: () => ({
        next: () => {
          target.delete(1)
          return { done: false, value: 1 }
        },
      }),
    }
    expect(() => target.union(viaNext)).toThrow(ConcurrentModificationError)
    const map = new TreeMap<number, string>([[1, 'a']])
    const entries = map.entrySet()
    const viaHas = {
      size: 9,
      has: () => {
        map.set(5, 'e')
        return true
      },
      keys: () => [][Symbol.iterator](),
    }
    expect(() => entries.isSubsetOf(viaHas)).toThrow(ConcurrentModificationError)
  })

  it('throws ConcurrentModificationError when the final next() changes a fail-fast receiver [025 S4-AC2]', () => {
    for (const method of METHODS) {
      const set = new TreeSet([1, 2, 3])
      const other = {
        size: 1,
        has: () => false,
        keys: () => ({
          next: (): IteratorResult<number> => {
            set.add(50)
            return { done: true, value: undefined }
          },
        }),
      }
      if (method === 'isSubsetOf') continue // walks the receiver, never calls next()
      expect(() => call(set, method, other), method).toThrow(ConcurrentModificationError)
    }
  })

  it('gives the recorded native results when a call grows a hash receiver [025 S4-AC3]', () => {
    // Recorded from the native methods: the member added during the walk is visited.
    const expected = { intersection: [1, 3, 4], isSubsetOf: false, isDisjointFrom: false }
    for (const method of ['intersection', 'isSubsetOf', 'isDisjointFrom'] as const) {
      for (const receiver of [new HashSet([1, 2, 3]), new LinkedHashSet([1, 2, 3])]) {
        const other = {
          size: 10,
          has: (value: number) => {
            if (value === 1) receiver.add(4)
            return value !== 2
          },
          keys: () => [][Symbol.iterator](),
        }
        expect(outcome(call(receiver, method, other)), method).toEqual(expected[method])
      }
    }
  })

  it.skipIf(!nativeHasMethods)(
    'continues as live iteration does when a hash receiver changes [025 S4-AC3]',
    () => {
      const run = (receiver: { add(value: number): unknown }, method: Method) => {
        const other = {
          size: 10,
          has: (value: number) => {
            if (value === 1) receiver.add(4)
            return value !== 2
          },
          keys: () => [][Symbol.iterator](),
        }
        return outcome(call(receiver, method, other))
      }
      for (const method of ['intersection', 'isSubsetOf', 'isDisjointFrom'] as const) {
        const native = new Set([1, 2, 3])
        expect(run(new HashSet([1, 2, 3]), method)).toEqual(run(native, method))
        expect(run(new LinkedHashSet([1, 2, 3]), method)).toEqual(run(new Set([1, 2, 3]), method))
      }
    },
  )

  it('throws when the receiver’s own key or comparator changes it [025 S4-AC4]', () => {
    const hashed: HashSet<number> = new HashSet<number>([1, 2, 3], {
      key: (value) => {
        if (value === 50) hashed.add(-1)
        return value
      },
    })
    expect(() => hashed.isSupersetOf(yielding([50], 1))).toThrow(ConcurrentModificationError)
    const sorted: TreeSet<number> = new TreeSet<number>({
      comparator: (a, b) => {
        if (a === 50 || b === 50) sorted.add(-1)
        return a - b
      },
    })
    sorted.add(1).add(2)
    expect(() => sorted.isSupersetOf(yielding([50], 1))).toThrow(ConcurrentModificationError)
  })
})
