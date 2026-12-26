// The answers of an asynchronous provider, by query: typing `@lé`, then Backspace, then `é` again asks the server once. A
// least-recently-used cache of a bounded size (a `Map` keeps the order of insertion: an entry read is put back last), whose
// entries also expire after a time, so that a list does not show what the server stopped giving long ago. One per trigger and
// editor: two editors, or two triggers, share nothing.

export class AnswerCache<T> {
  private readonly entries = new Map<string, { value: T; expires: number }>();

  constructor(
    private readonly size: number,
    private readonly ttl: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The answer kept for `key`, unless it expired (then it goes). */
  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (entry.expires <= this.now()) return undefined;
    this.entries.set(key, entry);
    return entry.value;
  }

  /** Keeps an answer; past `size` entries, the least recently used goes. */
  set(key: string, value: T): void {
    if (this.size <= 0) return;
    this.entries.delete(key);
    this.entries.set(key, { value, expires: this.now() + this.ttl });
    while (this.entries.size > this.size) this.entries.delete(this.entries.keys().next().value!);
  }

  get count(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}
