/** A sentence of a catalogue: plain, or with a form for each number the language tells apart (chosen by its `count`). */
export type Plural = { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string };
export type Message = string | Plural;
