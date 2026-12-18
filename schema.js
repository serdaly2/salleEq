// SQL SCHEMA. "All possible constraints are written in SQL" => the database itself refuses bad data,
// even if the JavaScript has a bug.

export const SCHEMA_V1 = `
CREATE TABLE salles (
  code        TEXT PRIMARY KEY,
  nom         TEXT NOT NULL,
  capacite    INTEGER NOT NULL CHECK (capacite > 0),
  type        TEXT NOT NULL CHECK (type IN ('amphi','TP','réunion')),
  projecteur  INTEGER NOT NULL DEFAULT 0 CHECK (projecteur IN (0,1))
);
CREATE TABLE equipements (
  code         TEXT PRIMARY KEY,
  designation  TEXT NOT NULL,
  etat         TEXT NOT NULL DEFAULT 'disponible'
               CHECK (etat IN ('disponible','maintenance','indisponible'))
);
CREATE TABLE utilisateurs (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  nom   TEXT NOT NULL UNIQUE,
  role  TEXT NOT NULL CHECK (role IN ('enseignant','délégué','responsable'))
);
CREATE TABLE reservations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  salle         TEXT NOT NULL REFERENCES salles(code),            -- foreign keys
  utilisateur   INTEGER NOT NULL REFERENCES utilisateurs(id),
  date          TEXT NOT NULL,                                     -- 'YYYY-MM-DD'
  heure_debut   TEXT NOT NULL,                                     -- 'HH:MM' (text compares correctly)
  heure_fin     TEXT NOT NULL,
  participants  INTEGER NOT NULL CHECK (participants > 0),
  motif         TEXT,
  statut        TEXT NOT NULL DEFAULT 'demandé' CHECK (statut IN ('demandé','validé','refusé')),
  CHECK (heure_debut < heure_fin),
  CHECK (heure_debut >= '07:00' AND heure_fin <= '19:00'),
  UNIQUE (salle, date, heure_debut)                                -- no two bookings starting together
);
CREATE TABLE reservation_equipement (
  reservation  INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  equipement   TEXT NOT NULL REFERENCES equipements(code),
  PRIMARY KEY (reservation, equipement)
);

-- Triggers = rules that need to look at OTHER rows/tables. RAISE(ABORT) cancels the INSERT.
CREATE TRIGGER trg_capacite BEFORE INSERT ON reservations
WHEN NEW.participants > (SELECT capacite FROM salles WHERE code = NEW.salle)
BEGIN SELECT RAISE(ABORT, 'Capacité dépassée'); END;

CREATE TRIGGER trg_conflit BEFORE INSERT ON reservations
WHEN EXISTS (SELECT 1 FROM reservations r WHERE r.salle = NEW.salle AND r.date = NEW.date
             AND r.statut <> 'refusé' AND r.heure_debut < NEW.heure_fin AND NEW.heure_debut < r.heure_fin)
BEGIN SELECT RAISE(ABORT, 'Conflit de réservation'); END;
`;

// Migration v1 -> v2 (tracked with PRAGMA user_version): speeds up the conflict query.
export const MIGRATION_V2 = `
ALTER TABLE reservations ADD COLUMN cree_le TEXT;
CREATE INDEX idx_resa_salle_date ON reservations(salle, date);
`;

// The conflict query from the PDF. Two bookings overlap if debut1 < fin2 AND debut2 < fin1 (end excluded).
export const CONFLICT_SQL = `
SELECT COUNT(*) AS conflits FROM reservations
WHERE salle = :salle AND date = :date AND statut <> 'refusé'
AND heure_debut < :fin AND :debut < heure_fin`;
