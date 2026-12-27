import { useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';
import { Line } from './parts.tsx';

/** Signing out of the office. Inside Teams, Teams says who is there: signing out here would sign straight back in, so there is no button. */
export function SignOut() {
  const t = useT();
  const [leaving, setLeaving] = useState(false);
  if (office.inTeams) return null;
  const signOut = async () => {
    setLeaving(true);
    if (await office.logout()) return;
    setLeaving(false);
    useUi.getState().toast(t('toast.signOutFailed'), 'warn');
  };
  return <Button variant="quiet" icon="leave" data-testid="sign-out" disabled={leaving} onClick={() => void signOut()}>{t('settings.signOut')}</Button>;
}

/** One's own data as a file, and the end of the account. */
export function Account() {
  const t = useT();
  const [exporting, setExporting] = useState(false);
  const { set, toast } = useUi.getState();
  // The file is fetched like everything else, so it also comes where the session is not a cookie (inside Teams), and then handed to the browser to save.
  const download = async () => {
    setExporting(true);
    try {
      const r = await office.api('GET', '/api/me/export');
      if (r.status !== 200 || !r.json) throw new Error('no export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(r.json, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'hallway-export.json'; link.hidden = true;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      toast(t('settings.export.done'));
    } catch { toast(t('settings.export.failed'), 'warn'); }
    setExporting(false);
  };
  return (
    <>
      <Line text={t('settings.export.text')}><Button icon="download" data-testid="export-data" disabled={exporting} onClick={() => void download()}>{t('settings.export')}</Button></Line>
      <Line text={t('settings.delete.text')}><Button variant="danger" data-testid="delete-account" aria-haspopup="dialog" onClick={() => set({ dialog: 'deleteAccount' })}>{t('settings.delete')}</Button></Line>
    </>
  );
}
