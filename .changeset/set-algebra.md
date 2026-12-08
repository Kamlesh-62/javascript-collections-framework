---
"javascript-collections-framework": minor
---

Add `union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf` and `isDisjointFrom` to every set, following the native `Set` methods step for step and working on runtimes that lack them. The four that build a set return a new set of the receiver's kind with the same options: `HashSet`, `LinkedHashSet` or `TreeSet` (with the same order), and an immutable set for immutable sets. A map's `entrySet()` throws `UnsupportedOperationError` for those four. Export the `ReadonlySetLike` type for the argument.

Breaking for code that implements the set interfaces itself: `ReadonlySetCollection`, `SetCollection`, `SequencedSet` and `SortedSet` gain these seven required members.

Size, minified and gzipped: each set class adds about 1.2 kB; a bundle that imports only a map adds 2.0–2.9 kB, because the map now carries the set class its `keySet()` results use; the whole package adds about 2.5 kB.
