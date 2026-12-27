/**
 * Every sentence the office says, in English. One key is one whole sentence or label: nothing is
 * glued together from parts, because the parts would not fit another language. `{name}` is a
 * parameter. A message with forms (`one`, `other`) is chosen by its `count`.
 *
 * The German catalogue (de.ts) has to carry the same keys with the same parameters. A test says so
 * when it does not (catalogue.test.ts).
 *
 * The sentences live in one file per part of the page (en/core.ts, en/dock.ts, …), each owned by the
 * package that says them; this file only puts them together. Nobody but the foundation edits it.
 */
import { core } from './en/core.ts';
import { dock } from './en/dock.ts';
import { pane } from './en/pane.ts';
import { settings } from './en/settings.ts';
import { states } from './en/states.ts';
import { world } from './en/world.ts';
import { busy } from './en/busy.ts';

export type { Message, Plural } from './types.ts';

export const en = { ...core, ...world, ...dock, ...pane, ...settings, ...states, ...busy } as const;

export type MessageKey = keyof typeof en;
