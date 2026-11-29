-- Migration 004 (lot publication-jeu) : publications du jeu planifiées depuis l'admin (Docs/ref/publication-jeu.md).
-- Une ligne par demande : brouillon (une seule ligne), essai à blanc (essai = 1) ou vraie sortie (essai = 0).
-- demande_id : identifiant unique envoyé au mécanisme du jeu (client_payload.id) ; le mécanisme ignore un id déjà reçu.
-- heure : heure de sortie à l'heure de Paris avec son décalage (valeur envoyée telle quelle) ; heure_utc : la même en UTC (Z).
-- envoi_verrou_le : posé par une seule requête (UPDATE … WHERE envoi_verrou_le IS NULL) avant l'envoi : chaque envoi part une seule fois.
-- envoi_incertain = 1 : GitHub n'a pas répondu clairement ; avant tout nouvel envoi, l'exécution est cherchée par son nom.
CREATE TABLE publications_jeu (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  demande_id TEXT NOT NULL UNIQUE,
  essai INTEGER NOT NULL DEFAULT 0 CHECK (essai IN (0, 1)),
  statut TEXT NOT NULL CHECK (statut IN ('brouillon', 'planifie', 'envoye', 'en_cours', 'publie', 'echoue', 'annule')),
  version TEXT,
  pr INTEGER,
  sha TEXT,
  heure TEXT,
  heure_utc TEXT,
  liaison_source TEXT,
  liaison_libelle TEXT,
  liaison_le TEXT,
  envoi_verrou_le TEXT,
  envoi_incertain INTEGER NOT NULL DEFAULT 0,
  envoye_le TEXT,
  run_id INTEGER,
  run_url TEXT,
  run_evenement TEXT,
  etape TEXT,
  raison TEXT,
  compte_rendu TEXT,
  annulation_demandee_le TEXT,
  cree_le TEXT NOT NULL,
  modifie_le TEXT NOT NULL,
  termine_le TEXT
);

-- Une seule vraie sortie en attente à la fois (planifiée, envoyée ou en cours) ; un seul brouillon.
CREATE UNIQUE INDEX publications_jeu_une_active ON publications_jeu (essai) WHERE essai = 0 AND statut IN ('planifie', 'envoye', 'en_cours');
CREATE UNIQUE INDEX publications_jeu_un_brouillon ON publications_jeu (statut) WHERE statut = 'brouillon';

-- Journal de chaque demande (planification, envoi, suivi, annulation), affiché dans l'admin.
CREATE TABLE publications_jeu_evenements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  publication_id INTEGER NOT NULL REFERENCES publications_jeu (id),
  le TEXT NOT NULL,
  type TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX publications_jeu_evenements_pub ON publications_jeu_evenements (publication_id, id);
