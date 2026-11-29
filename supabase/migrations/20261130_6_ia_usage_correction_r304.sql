-- 20261130_6 — Correction du débit de la recherche web du 2026-11-29 (recette R304).
--
-- La recherche `0036c167-3b78-4d22-ba28-83f1291c809b` (Mayer, joint de porte du Lodi 10) a été réglée sur le total des
-- jetons d'entrée d'Hermes, cache compris, au prix plein : 2,43 $, ramenés à la réserve (120 crédits). Coût réel lu
-- dans `state.db` d'Hermes (session = id de la recherche) : 32 jetons d'entrée, 406 445 relus en cache, 52 064 écrits
-- en cache, 5 485 en sortie au tarif de claude-opus-4-8 = 0,6659 $ = 67 crédits. Le relais et l'edge rendent désormais
-- ce détail ; cette ligne-ci est corrigée à la main. Garde : ne touche que cette ligne, et seulement si elle porte encore
-- les valeurs erronées (rejouer ne change rien).

UPDATE majordhome.ia_usages
SET credits_reels = 67,
    cout_usd = 0.66591,
    jetons = jsonb_build_object('entree', 32, 'sortie', 5485, 'cache_lecture', 406445, 'cache_ecriture', 52064)
WHERE id = 'db35de8d-3178-4699-9120-13ee3a99e92e'
  AND usage = 'recherche_web'
  AND credits_reels = 120
  AND (jetons->>'entree')::int = 458541;
