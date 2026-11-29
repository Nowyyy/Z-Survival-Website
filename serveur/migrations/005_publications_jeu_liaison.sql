-- Migration 005 (lot publication-jeu-2) : suivi automatique de la liaison avec la publication programmée du site, et protection du site.
-- liaison_etat : dernier état vu de la liaison (alignee, deplacee, decalee, perdue), pour ne noter chaque changement qu'une fois.
-- site_protection : sort du changement programmé de l'accueil quand la sortie du jeu échoue ou est annulée avant l'heure :
--   NULL (rien fait), retire (programmation retirée), garde (le propriétaire a choisi de la garder), sans_objet (l'accueil n'était plus programmé
--   à cette minute), trop_tard (moins de 5 minutes avant l'heure), echec (écriture impossible : nouvel essai au passage suivant).
ALTER TABLE publications_jeu ADD COLUMN liaison_etat TEXT;
ALTER TABLE publications_jeu ADD COLUMN site_protection TEXT;
