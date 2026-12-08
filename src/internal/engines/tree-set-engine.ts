// The engine behind `TreeSet`: the whole ordered tree, in ascending order. The public class holds
// one engine and delegates to it, so nothing here reaches the published types.
//
// `add`, `has` and `delete` take the tree's plain descent when it applies (natural order, a
// non-empty tree, the element and the stored elements all numbers or all strings): no user code
// runs and nothing can fail, so no label is made. Every other element, and every view, takes the
// general path of `AbstractSortedSet`.

import type { Comparator } from '../../functions/comparators'
import type { SortedSet } from '../../interfaces/sorted-set'
import { requireElement } from '../checks'
import { ChangeCounter } from '../revision'
import { AbstractSortedSet, type Bound } from '../skeletons/abstract-sorted-set'
import { ReversedView, SubSetView } from '../views/tree-set-views'
import { OrderedTree, reversing, TreeNode } from './ordered-tree'

/**
 * A sorted set over a red-black tree.
 *
 * @internal
 */
export class TreeSetEngine<E> extends AbstractSortedSet<E> {
  private readonly facade: SortedSet<E>

  /**
   * @param facade - The public set, for identity and callbacks.
   * @param order - The comparator, or `undefined` for natural order.
   * @param descending - Whether the set walks its tree from the greatest member down: natural order
   *   reversed, with the natural-order rules kept.
   */
  constructor(facade: SortedSet<E>, order: Comparator<E> | undefined, descending = false) {
    super(new OrderedTree<E>(order, new ChangeCounter()), undefined, undefined, descending)
    this.facade = facade
  }

  /** The reversing comparator of a descending set, made once. */
  private reversing: Comparator<E> | undefined = undefined

  get [Symbol.toStringTag](): string {
    return 'TreeSet'
  }

  get owner(): SortedSet<E> {
    return this.facade
  }

  comparator(): Comparator<E> | undefined {
    if (!this.descending) return this.tree.order
    if (this.reversing === undefined) this.reversing = reversing(this.tree.order)
    return this.reversing
  }

  override add(element: E): this {
    const tree = this.tree
    if (!tree.plain(element)) return super.add(element)
    if (tree.locatePlain(element) === null) {
      tree.linkPlain(new TreeNode((element as unknown) === 0 ? (0 as E) : element))
      this.changes.structural()
    }
    return this
  }

  override has(element: E): boolean {
    const tree = this.tree
    if (!tree.plain(element)) return super.has(element)
    return tree.findPlain(element) !== null
  }

  override delete(element: E): boolean {
    const tree = this.tree
    if (!tree.plain(element)) return super.delete(element)
    const node = tree.findPlain(element)
    if (node === null) return false
    tree.remove(node)
    this.changes.structural()
    return true
  }

  reversed(): SortedSet<E> {
    return new ReversedView(this)
  }

  protected openRange(low: Bound<E> | undefined, high: Bound<E> | undefined): SortedSet<E> {
    const range = new SubSetView(this.tree, low, high)
    return this.descending ? new ReversedView(range) : range
  }

  /**
   * Fills a new, empty set with `items`: in strictly ascending order (checked with one comparison
   * per neighbouring pair) the tree is built directly; otherwise each element is added in turn,
   * so the first of several equal elements is kept.
   */
  build(items: E[], where: string): void {
    const tree = this.tree
    const natural = tree.order === undefined
    if (natural) {
      for (let i = 0; i < items.length; i++) {
        requireElement(items[i], where)
        if ((items[i] as unknown) === 0) items[i] = 0 as E
      }
    }
    const expected = this.changes.structure
    let sorted = 1
    if (items.length === 1 && natural) {
      const only = items[0] as E
      tree.compare(only, only, where, expected)
    }
    while (
      sorted < items.length &&
      tree.compare(items[sorted - 1] as E, items[sorted] as E, where, expected) < 0
    ) {
      sorted++
    }
    tree.buildSorted(sorted >= items.length ? items : items.slice(0, sorted))
    for (let i = sorted; i < items.length; i++) tree.insert(items[i] as E, where, expected)
    if (tree.count > 0) this.changes.structural()
  }

  /** Fills a new, empty set with a copy of `source`'s tree. No comparisons. */
  copyFrom(source: TreeSetEngine<E>): void {
    this.tree.makers = source.tree.makers
    this.tree.copyFrom(source.tree)
    if (this.tree.count > 0) this.changes.structural()
  }
}
