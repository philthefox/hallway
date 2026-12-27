import type { AriaAttributes, ReactNode } from 'react';

export interface RowProps extends AriaAttributes {
  leading?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  /** What stands at the end: a time, a count, small buttons. Buttons here are pressed on their own, not with the row. */
  trailing?: ReactNode;
  selected?: boolean;
  /** With it, the row's main part is a button. Without it, the row only shows. */
  onPress?: () => void;
  as?: 'li' | 'div';
  testid?: string;
  id?: string;
}

/**
 * A row of a list: something at the front, a title, a line under it, something at the end. The
 * part that is pressed is a button of its own inside the row, so buttons at the end never sit
 * inside another button.
 */
export function Row({ leading, title, meta, trailing, selected = false, onPress, as: Tag = 'li', testid, id, ...aria }: RowProps) {
  const text = <span className="vo-rowitem-text"><span className="vo-rowitem-title">{title}</span>{meta != null && meta !== false && <span className="vo-rowitem-meta">{meta}</span>}</span>;
  return (
    <Tag id={id} className={`vo-rowitem${onPress ? ' vo-rowitem--press' : ''}${selected ? ' is-selected' : ''}`} data-testid={testid} {...(onPress ? {} : aria)}>
      {onPress
        ? <button type="button" className="vo-rowitem-main" onClick={onPress} aria-current={selected || undefined} {...aria}>{leading}{text}</button>
        : <>{leading}{text}</>}
      {trailing != null && trailing !== false && <span className="vo-rowitem-trailing">{trailing}</span>}
    </Tag>
  );
}
