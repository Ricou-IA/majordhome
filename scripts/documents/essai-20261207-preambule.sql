-- Préambule de l'essai annulé de 20261207_1..3 en production (après les migrations, avant les assertions).
-- Les assertions de la tranche 1 supposent, comme sur le harnais, qu'aucun document réel n'est identifiable : la prise
-- (rag_identification_prendre, tri par priorité puis date) prendrait sinon des documents réels avant les fixtures, et
-- le réveil du cron serait vrai à cause d'eux. Dans la transaction de l'essai (annulée), les documents réels passent
-- donc « en cours » sous un bail d'une heure : ni prenables, ni relançables (relancer ne vise que faite / echec), ni
-- réveil. Rien n'est conservé.
DO $pre$
DECLARE v_n int;
BEGIN
  UPDATE majordhome.rag_documents
     SET identification = 'en_cours', identification_bail = now() + interval '1 hour', identification_jeton = gen_random_uuid()
   WHERE identification IN ('a_faire', 'en_cours', 'faite', 'echec');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'essai 20261207 : % documents réels mis de côté pour l''essai', v_n;
END $pre$;
