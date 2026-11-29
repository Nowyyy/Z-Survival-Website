-- Migration 006 (lot publication-jeu-4) : réveils programmés dans Cloud Tasks (serveur/src/reveils.js), un par minute visée.
-- Sert à ne pas recréer la même tâche à chaque lecture de l'admin et à afficher le prochain réveil ; les lignes de plus d'un jour sont effacées.
CREATE TABLE reveils (
  le TEXT PRIMARY KEY,
  nom TEXT NOT NULL,
  cree_le TEXT NOT NULL
);
