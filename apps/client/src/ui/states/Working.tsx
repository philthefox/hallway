import { WorkingPage } from './pages.tsx';

/** A wait with a name: what is happening, and a sentence about it. */
export function Working({ title, text }: { title: string; text: string }) { return <WorkingPage title={title} text={text} />; }
