/* The setup page of the desktop app: which office it opens. Talks to the app only through window.hallwaySetup (preload.cjs). */
'use strict';

const WORDS = {
  en: {
    title: 'Welcome to Hallway', lead: 'Enter the address of your office. You get it from whoever runs Hallway in your organisation.',
    'title.change': 'Office address', 'lead.change': 'Hallway opens this office. Signing in again may be needed after a change.',
    'title.unreachable': 'Hallway cannot reach your office', 'lead.unreachable': 'Check your connection, or whether the address is still right.',
    label: 'Office address', save: 'Continue', cancel: 'Cancel', retry: 'Try again', anyway: 'Use it anyway', checking: 'Checking…',
    empty: 'Please enter the address.', invalid: 'This is not a web address.', credentials: 'The address must not contain a name or password.',
    not_https: 'The address has to start with https://.', loopback: 'Addresses on this computer only work in a development build.',
    unreachable: 'No office answered at this address. Check it, or use it anyway if the office is down for the moment.',
    version: 'Hallway {v}',
  },
  de: {
    title: 'Willkommen bei Hallway', lead: 'Gib die Adresse deines Büros ein. Du bekommst sie von der Person, die Hallway in deiner Organisation betreibt.',
    'title.change': 'Adresse des Büros', 'lead.change': 'Hallway öffnet dieses Büro. Nach einer Änderung musst du dich eventuell neu anmelden.',
    'title.unreachable': 'Hallway erreicht dein Büro nicht', 'lead.unreachable': 'Prüfe deine Verbindung, oder ob die Adresse noch stimmt.',
    label: 'Adresse des Büros', save: 'Weiter', cancel: 'Abbrechen', retry: 'Erneut versuchen', anyway: 'Trotzdem verwenden', checking: 'Wird geprüft …',
    empty: 'Bitte gib die Adresse ein.', invalid: 'Das ist keine Webadresse.', credentials: 'Die Adresse darf keinen Namen und kein Passwort enthalten.',
    not_https: 'Die Adresse muss mit https:// beginnen.', loopback: 'Adressen auf diesem Computer gehen nur in einer Entwicklungsversion.',
    unreachable: 'Unter dieser Adresse antwortet kein Büro. Prüfe sie, oder verwende sie trotzdem, wenn das Büro gerade nicht erreichbar ist.',
    version: 'Hallway {v}',
  },
};
const lang = (navigator.language || 'en').toLowerCase().startsWith('de') ? 'de' : 'en';
const t = key => WORDS[lang][key] ?? WORDS.en[key] ?? key;
document.documentElement.lang = lang;

const $ = id => document.getElementById(id);
const input = $('url'), problem = $('problem'), save = $('save'), cancel = $('cancel'), anyway = $('anyway');
for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);

const say = reason => {
  problem.hidden = !reason;
  problem.textContent = reason ? t(reason) : '';
  anyway.hidden = reason !== 'unreachable';
  input.setAttribute('aria-invalid', reason ? 'true' : 'false');
};
const busy = on => { save.disabled = on; anyway.disabled = on; save.textContent = on ? t('checking') : t('save'); };

async function submit(force) {
  say('');
  busy(true);
  try {
    const result = await window.hallwaySetup.save(input.value, force);
    if (!result.ok) { say(result.reason); if (result.url) input.value = result.url; }
  } finally { busy(false); }
}

$('form').addEventListener('submit', e => { e.preventDefault(); void submit(false); });
anyway.addEventListener('click', () => void submit(true));
cancel.addEventListener('click', () => window.hallwaySetup.cancel());
input.addEventListener('input', () => say(''));

void window.hallwaySetup.info().then(info => {
  if (info.url) input.value = info.url;
  if (info.mode === 'change' || info.mode === 'unreachable') {
    $('title').textContent = t(`title.${info.mode}`);
    $('lead').textContent = t(`lead.${info.mode}`);
    cancel.hidden = false;
    if (info.mode === 'unreachable') cancel.textContent = t('retry');
  }
  if (info.allowLoopback) input.placeholder = 'https://hallway.example.com  ·  http://localhost:5173';
  $('version').textContent = t('version').replace('{v}', info.version);
  input.focus();
  input.select();
});
