// RULES + SQL queries. Every function takes the database `db` as a parameter,
// so the same code runs in the browser AND in node:test (with sql.js).
import { CONFLICT_SQL } from './schema.js';

// sql.js wants named parameters written with their prefix: {':salle': 'TP1'}
const named = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [':' + k, v]));

// Run a SELECT and return an array of plain objects.
export function rows(db, sql, params = {}) {
  const st = db.prepare(sql);
  st.bind(named(params));
  const out = [];
  while (st.step()) out.push(st.getAsObject());
  st.free();
  return out;
}

export const minutes = hhmm => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);

// Occupancy rate = booked minutes / available minutes (5 days x 12 h by default), in %.
export const tauxOccupation = (minutesReservees, jours = 5, heuresParJour = 12) =>
  Math.round(100 * minutesReservees / (jours * heuresParJour * 60));

// Monday..Friday ISO dates of the week containing `iso`.
export function weekDates(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return Array.from({ length: 5 }, (_, i) => {
    const x = new Date(d); x.setUTCDate(d.getUTCDate() + i); return x.toISOString().slice(0, 10);
  });
}

// Number of conflicting bookings (the PDF's query).
export const conflits = (db, { salle, date, debut, fin }) =>
  rows(db, CONFLICT_SQL, { salle, date, debut, fin })[0].conflits;

// Free rooms: capacity >= cap AND no overlapping non-refused booking.
export const sallesLibres = (db, { cap, date, debut, fin }) => rows(db, `
  SELECT * FROM salles s WHERE s.capacite >= :cap AND NOT EXISTS (
    SELECT 1 FROM reservations r WHERE r.salle = s.code AND r.date = :date AND r.statut <> 'refusé'
    AND r.heure_debut < :fin AND :debut < r.heure_fin) ORDER BY s.capacite`, { cap, date, debut, fin });

// Occupied minutes of a room over a week: only validated reservations count.
export function minutesSalle(db, salle, dateDansSemaine) {
  const w = weekDates(dateDansSemaine);
  return rows(db, `SELECT heure_debut d, heure_fin f FROM reservations
    WHERE salle = :salle AND date BETWEEN :a AND :b AND statut = 'validé'`, { salle, a: w[0], b: w[4] })
    .reduce((s, r) => s + minutes(r.f) - minutes(r.d), 0);
}

export function equipementDisponible(db, code, date, debut, fin) {
  const equipement = rows(db,
    'SELECT etat FROM equipements WHERE code = :code',
    { code })[0];
  if (!equipement || !['disponible', 'bon'].includes(equipement.etat)) return false;
  return rows(db, `
    SELECT COUNT(*) n
    FROM reservation_equipement re
    JOIN reservations r ON r.id = re.reservation
    WHERE re.equipement = :code
      AND r.date = :date
      AND r.statut <> 'refusé'
      AND r.heure_debut < :fin
      AND :debut < r.heure_fin`, { code, date, debut, fin })[0].n === 0;
}

// RULE: a "délégué" may only book TP rooms, at most 4 hours per week.
export function regleDelegue(role, typeSalle, minutesDejaReservees, minutesDemandees) {
  if (role !== 'délégué') return { ok: true };
  if (typeSalle !== 'TP') return { ok: false, erreur: 'Un délégué ne peut réserver que des salles de TP' };
  if (minutesDejaReservees + minutesDemandees > 240) return { ok: false, erreur: 'Maximum 4 h par semaine pour un délégué' };
  return { ok: true };
}

// Create a booking (+ equipment) after ALL the checks. Returns { ok, id } or { ok:false, erreur }.
export function creerReservation(db, r, equipements = []) {
  const salle = rows(db, 'SELECT * FROM salles WHERE code = :c', { c: r.salle })[0];
  const user = rows(db, 'SELECT * FROM utilisateurs WHERE id = :i', { i: r.utilisateur })[0];
  if (!salle || !user) return { ok: false, erreur: 'Salle ou utilisateur inconnu' };
  if (!r.date || !/^\d{4}-\d{2}-\d{2}$/.test(r.date))
    return { ok: false, erreur: 'Date invalide' };
  if (typeof r.heure_debut !== 'string' || typeof r.heure_fin !== 'string')
    return { ok: false, erreur: 'Créneau horaire invalide' };
  if (r.heure_debut >= r.heure_fin)
    return { ok: false, erreur: 'L’heure de fin doit être après l’heure de début' };
  if (r.heure_debut < '07:00' || r.heure_fin > '19:00')
    return { ok: false, erreur: 'La réservation doit être comprise entre 07:00 et 19:00' };
  if (!Number.isInteger(r.participants) || r.participants <= 0)
    return { ok: false, erreur: 'Nombre de participants invalide' };
  if (r.participants > salle.capacite) return { ok: false, erreur: `Capacité dépassée (max ${salle.capacite})` };

  const w = weekDates(r.date);
  const deja = rows(db, `SELECT heure_debut d, heure_fin f FROM reservations
      WHERE utilisateur = :u AND date BETWEEN :a AND :b AND statut <> 'refusé'`, { u: user.id, a: w[0], b: w[4] })
    .reduce((s, x) => s + minutes(x.f) - minutes(x.d), 0);
  const d = regleDelegue(user.role, salle.type, deja, minutes(r.heure_fin) - minutes(r.heure_debut));
  if (!d.ok) return d;

  if (conflits(db, { salle: r.salle, date: r.date, debut: r.heure_debut, fin: r.heure_fin }) > 0)
    return { ok: false, erreur: 'Conflit : la salle est déjà réservée sur ce créneau' };

  for (const code of equipements) {
    if (!equipementDisponible(db, code, r.date, r.heure_debut, r.heure_fin))
      return { ok: false, erreur: `Équipement indisponible : ${code}` };
  }

  try {
    db.run('BEGIN');                                   // booking + equipment: all or nothing
    db.run(`INSERT INTO reservations (salle, utilisateur, date, heure_debut, heure_fin, participants, motif)
            VALUES (:salle,:utilisateur,:date,:heure_debut,:heure_fin,:participants,:motif)`,
      named({ salle: r.salle, utilisateur: r.utilisateur, date: r.date, heure_debut: r.heure_debut,
              heure_fin: r.heure_fin, participants: r.participants, motif: r.motif || '' }));
    const id = rows(db, 'SELECT last_insert_rowid() AS id')[0].id;
    for (const e of equipements) db.run('INSERT INTO reservation_equipement VALUES (:r,:e)', named({ r: id, e }));
    db.run('COMMIT');
    return { ok: true, id };
  } catch (err) {
    db.run('ROLLBACK');
    return { ok: false, erreur: err.message };         // e.g. a trigger or CHECK refused it
  }
}

export function changerStatut(db, id, statut) {
  if (!['validé', 'refusé'].includes(statut))
    return { ok: false, erreur: 'Statut non autorisé' };
  const reservation = rows(db, 'SELECT statut FROM reservations WHERE id = :id', { id })[0];
  if (!reservation) return { ok: false, erreur: 'Réservation introuvable' };
  if (reservation.statut !== 'demandé')
    return { ok: false, erreur: 'Seule une demande peut être traitée' };
  db.run('UPDATE reservations SET statut = :statut WHERE id = :id',
    named({ statut, id }));
  return { ok: true };
}
