// Needs: npm install   (sql.js runs SQLite inside node)
import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { SCHEMA_V1, MIGRATION_V2 } from './schema.js';
import { conflits, creerReservation, sallesLibres, tauxOccupation, minutesSalle, rows } from './logic.js';

const SQL = await initSqlJs();
function freshDb() {
  const db = new SQL.Database();
  db.run('PRAGMA foreign_keys = ON');
  db.run(SCHEMA_V1); db.run(MIGRATION_V2);
  db.run(`INSERT INTO salles VALUES ('TP1','Salle de TP 1',40,'TP',0),('TP2','Salle de TP 2',40,'TP',0),
          ('A100','Amphi',250,'amphi',1),('R1','Réunion',15,'réunion',1)`);
  db.run(`INSERT INTO equipements VALUES ('VP1','Vidéoprojecteur 1','disponible')`);
  db.run(`INSERT INTO utilisateurs (nom, role) VALUES ('Prof','enseignant'),('Délégué','délégué'),('Resp','responsable')`);
  db.run(`INSERT INTO reservations (salle,utilisateur,date,heure_debut,heure_fin,participants,statut)
          VALUES ('TP1',1,'2026-12-14','08:00','10:00',30,'validé')`);   // existing booking of the imposed case
  return db;
}
const mon = (debut, fin) => ({ salle: 'TP1', date: '2026-12-14', debut, fin });

test('conflict query: 09:30-11:00 refused, 10:00-12:00 accepted (end excluded)', () => {
  const db = freshDb();
  assert.equal(conflits(db, mon('09:30', '11:00')), 1);
  assert.equal(conflits(db, mon('10:00', '12:00')), 0);
});
test('creerReservation applies the same rule', () => {
  const db = freshDb();
  const base = { salle: 'TP1', utilisateur: 1, date: '2026-12-14', participants: 20 };
  assert.equal(creerReservation(db, { ...base, heure_debut: '09:30', heure_fin: '11:00' }).ok, false);
  assert.equal(creerReservation(db, { ...base, heure_debut: '10:00', heure_fin: '12:00' }, ['VP1']).ok, true);
  assert.equal(rows(db, 'SELECT COUNT(*) n FROM reservation_equipement')[0].n, 1);
});
test('the DATABASE refuses a conflict even without the JS check (trigger)', () => {
  const db = freshDb();
  assert.throws(() => db.run(`INSERT INTO reservations (salle,utilisateur,date,heure_debut,heure_fin,participants)
    VALUES ('TP1',1,'2026-12-14','09:00','10:30',10)`), /Conflit/);
});
test('capacity and delegate rules', () => {
  const db = freshDb();
  assert.equal(creerReservation(db, { salle: 'TP1', utilisateur: 1, date: '2026-12-15', heure_debut: '08:00', heure_fin: '09:00', participants: 41 }).ok, false);
  assert.equal(creerReservation(db, { salle: 'A100', utilisateur: 2, date: '2026-12-15', heure_debut: '08:00', heure_fin: '09:00', participants: 10 }).ok, false); // delegate + amphi
  const ok = h => creerReservation(db, { salle: 'TP2', utilisateur: 2, date: '2026-12-16', heure_debut: h[0], heure_fin: h[1], participants: 10 });
  assert.equal(ok(['08:00', '12:00']).ok, true);     // 4 h: allowed
  assert.equal(ok(['13:00', '14:00']).ok, false);    // 5 h in the week: refused
});
test('free rooms and 30 % occupancy', () => {
  const db = freshDb();
  const libres = sallesLibres(db, { cap: 40, date: '2026-12-14', debut: '08:00', fin: '09:00' }).map(s => s.code);
  assert.deepEqual(libres.sort(), ['A100', 'TP2']);
  assert.equal(tauxOccupation(18 * 60), 30);                         // imposed case: 18 h of 60 h
  assert.equal(minutesSalle(db, 'TP1', '2026-12-16'), 120);
});
test('equipment conflicts are detected during booking', () => {
  const db = freshDb();
  const existing = creerReservation(db, {
    salle: 'TP1', utilisateur: 1, date: '2026-12-15',
    heure_debut: '08:00', heure_fin: '10:00', participants: 20
  }, ['VP1']);
  assert.equal(existing.ok, true);
  const conflict = creerReservation(db, {
    salle: 'TP2', utilisateur: 1, date: '2026-12-15',
    heure_debut: '09:00', heure_fin: '11:00', participants: 20
  }, ['VP1']);
  assert.equal(conflict.ok, false);
});
