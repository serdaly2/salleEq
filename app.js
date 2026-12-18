import { h, mount, today, registerSW } from './util.js';
import { initDb, getDb, persist, exportSqlite, importSqlite } from './db.js';
import * as L from './logic.js';

const state = { view: 'calendrier', user: 1, salle: 'TP1', date: today() };
const $app = document.getElementById('app');
const VIEWS = { calendrier: 'Calendrier', reserver: 'Réserver', recherche: 'Salles libres', validation: 'Validation', stats: 'Occupation', backup: 'Sauvegarde' };
const q = (sql, p) => L.rows(getDb(), sql, p);
let installationEnAttente = null;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installationEnAttente = event;
  document.getElementById('installer').hidden = false;
});
document.getElementById('installer').addEventListener('click', async () => {
  if (!installationEnAttente) return;
  installationEnAttente.prompt();
  await installationEnAttente.userChoice;
  installationEnAttente = null;
  document.getElementById('installer').hidden = true;
});

function go(v) { state.view = v; render(); }
function render() {
  const users = q('SELECT * FROM utilisateurs');
  const who = h('select', { onchange: e => { state.user = +e.target.value; render(); } },
    ...users.map(u => h('option', { value: u.id, selected: u.id === state.user }, `${u.nom} (${u.role})`)));
  mount(document.getElementById('nav'), Object.entries(VIEWS).map(([k, label]) =>
    h('button', { class: k === state.view ? 'on' : '', onclick: () => go(k) }, label)), who);
  mount($app, views[state.view]());
}

const salleSelect = () => h('select', { onchange: e => { state.salle = e.target.value; render(); } },
  ...q('SELECT code, nom FROM salles').map(s => h('option', { value: s.code, selected: s.code === state.salle }, `${s.code} — ${s.nom}`)));
const dateInput = () => h('input', { type: 'date', value: state.date, onchange: e => { state.date = e.target.value || today(); render(); } });

// ---------- 1. WEEKLY CALENDAR (07:00 -> 19:00) ----------
function calendrier() {
  const days = L.weekDates(state.date);
  const resa = q(`SELECT r.*, u.nom AS qui FROM reservations r JOIN utilisateurs u ON u.id = r.utilisateur
                  WHERE salle = :s AND date BETWEEN :a AND :b AND statut <> 'refusé'`, { s: state.salle, a: days[0], b: days[4] });
  const hours = Array.from({ length: 12 }, (_, i) => String(7 + i).padStart(2, '0') + ':00');
  const cell = (d, hh) => {
    const r = resa.find(x => x.date === d && x.heure_debut <= hh && hh < x.heure_fin);
    return h('td', { class: r ? (r.statut === 'validé' ? 'ok' : 'muted') : '' }, r ? `${r.qui.split(' ')[0]} (${r.statut})` : '');
  };
  return [h('div', { class: 'row' }, salleSelect(), dateInput()),
    h('div', { class: 'scroll' }, h('table', {}, h('tr', {}, h('th', {}, 'Heure'), ...days.map(d => h('th', {}, d.slice(5)))),
      ...hours.map(hh => h('tr', {}, h('td', {}, hh), ...days.map(d => cell(d, hh))))))];
}

// ---------- 2. BOOKING (room + equipment together) ----------
function reserver() {
  const f = { date: h('input', { type: 'date', value: state.date }), debut: h('input', { type: 'time', value: '08:00', min: '07:00', max: '19:00', step: 1800 }),
              fin: h('input', { type: 'time', value: '10:00', min: '07:00', max: '19:00', step: 1800 }), n: h('input', { type: 'number', min: 1, value: 20 }), motif: h('input', { placeholder: 'Motif' }) };
  const salle = h('select', {}, ...q('SELECT code, nom, capacite FROM salles').map(s => h('option', { value: s.code }, `${s.code} (${s.capacite} places)`)));
  const eq = q("SELECT * FROM equipements WHERE etat IN ('disponible','bon')").map(e => ({ e, box: h('input', { type: 'checkbox' }) }));
  return [h('label', {}, 'Salle', salle), h('label', {}, 'Date', f.date), h('label', {}, 'Début', f.debut), h('label', {}, 'Fin', f.fin),
    h('label', {}, 'Participants', f.n), h('label', {}, 'Motif', f.motif), h('b', {}, 'Équipements'),
    ...eq.map(({ e, box }) => h('label', {}, box, ' ' + e.designation)),
    h('button', { class: 'primary', onclick: async () => {
      const res = L.creerReservation(getDb(), { salle: salle.value, utilisateur: state.user, date: f.date.value, heure_debut: f.debut.value,
        heure_fin: f.fin.value, participants: +f.n.value, motif: f.motif.value }, eq.filter(x => x.box.checked).map(x => x.e.code));
      if (!res.ok) return alert('Refusé : ' + res.erreur);
      await persist(); alert('Demande enregistrée (statut : demandé)'); state.salle = salle.value; state.date = f.date.value; go('calendrier');
    } }, 'Envoyer la demande')];
}

// ---------- 3. FREE-ROOM SEARCH ----------
let found = null;
function recherche() {
  const cap = h('input', { type: 'number', value: 40, min: 1 }), date = h('input', { type: 'date', value: state.date });
  const d = h('input', { type: 'time', value: '10:00' }), f = h('input', { type: 'time', value: '12:00' });
  return [h('label', {}, 'Places minimum', cap), h('label', {}, 'Date', date), h('label', {}, 'De', d), h('label', {}, 'À', f),
    h('button', { class: 'primary', onclick: () => { found = L.sallesLibres(getDb(), { cap: +cap.value, date: date.value, debut: d.value, fin: f.value }); render(); } }, 'Chercher'),
    ...(found ? (found.length ? found.map(s => h('div', { class: 'card' }, `${s.code} — ${s.nom} (${s.capacite} places)`)) : [h('p', { class: 'late' }, 'Aucune salle libre')]) : [])];
}

// ---------- 4. VALIDATION by the "responsable" ----------
function validation() {
  const me = q('SELECT role FROM utilisateurs WHERE id = :i', { i: state.user })[0];
  const list = q(`SELECT r.*, u.nom AS qui FROM reservations r JOIN utilisateurs u ON u.id = r.utilisateur WHERE statut = 'demandé' ORDER BY date, heure_debut`);
  const set = async (id, statut) => {
    const res = L.changerStatut(getDb(), id, statut);
    if (!res.ok) return alert(res.erreur);
    await persist();
    render();
  };
  return [me.role !== 'responsable' ? h('p', { class: 'muted' }, 'Seul le responsable peut valider (changez d\'utilisateur en haut).') : '',
    ...(list.length ? list : [{ empty: true }]).map(r => r.empty ? h('p', {}, 'Aucune demande en attente.') : h('div', { class: 'card row' },
      h('span', { class: 'grow' }, `#${r.id} ${r.salle} ${r.date} ${r.heure_debut}-${r.heure_fin} — ${r.qui} — ${r.motif || ''}`),
      me.role === 'responsable' ? [h('button', { class: 'primary', onclick: () => set(r.id, 'validé') }, 'Valider'), h('button', { class: 'danger', onclick: () => set(r.id, 'refusé') }, 'Refuser')] : ''))];
}

// ---------- 5. OCCUPANCY ----------
function stats() {
  return [dateInput(), h('table', {}, h('tr', {}, h('th', {}, 'Salle'), h('th', {}, 'Heures réservées'), h('th', {}, 'Taux (5 × 12 h)')),
    ...q('SELECT code FROM salles').map(s => { const m = L.minutesSalle(getDb(), s.code, state.date);
      return h('tr', {}, h('td', {}, s.code), h('td', {}, (m / 60).toFixed(1) + ' h'), h('td', {}, L.tauxOccupation(m) + ' %')); }))];
}

function backup() {
  const file = h('input', { type: 'file', accept: '.sqlite,.db' });
  return [h('button', { class: 'primary', onclick: exportSqlite }, 'Exporter (.sqlite)'), h('h2', {}, 'Importer'), file,
    h('button', { onclick: async () => { if (!file.files[0] || !confirm('Remplacer toutes les données ?')) return;
      try { await importSqlite(file.files[0]); go('calendrier'); } catch { alert('Fichier invalide'); } } }, 'Importer')];
}

const views = { calendrier, reserver, recherche, validation, stats, backup };
(async () => {
  registerSW();
  await initDb(await (await fetch('donnees.json')).json());
  render();
})();
