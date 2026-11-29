// Essai local de la préparation d'un document (même code que l'action preparer d'ia-notice, sans écriture en base).
// Usage (relais ia-banc-relais déployé, cf. banc-notice.mjs --relais) :
//   DENO_NO_PACKAGE_JSON=1 deno run -A --node-modules-dir=none scripts/ia/essai-preparation.ts <repo> <pdf> <MDH_IMPORT_SECRET>
// Écrit <pdf>-transcription.json à côté du PDF. Rien en base.
const [repo, chemin, secret] = Deno.args;
const u = (p: string) => new URL("file:///" + repo.replace(/^\/c\//, "C:/") + "/" + p).href;
const { lirePdfTexte, extrairePages, versBase64 } = await import(u("supabase/functions/_shared/ia.ts"));
const { choisirMethode } = await import(u("supabase/functions/_shared/ia/lisibilite.js"));
const g = await import(u("supabase/functions/ia-notice/gardes.js"));
const octets = await Deno.readFile(chemin);
const brutes: string[] = await lirePdfTexte(octets);
const choix = choisirMethode(brutes);
console.log(JSON.stringify({ nbPages: brutes.length, methode: choix.methode, pagesALire: choix.pagesALire, qualite: choix.qualite }));
const pages: Record<number, string> = {};
let restantes = [...choix.pagesALire];
let total = { in: 0, out: 0 };
while (restantes.length) {
  const lot = restantes.slice(0, g.PAGES_PAR_LOT);
  const pdfLot = await extrairePages(octets, lot);
  const debut = performance.now();
  const r = await fetch("https://ejqqqwudmizqisdkxohw.supabase.co/functions/v1/ia-banc-relais", {
    method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-5-5", max_tokens: g.MAX_TOKENS_TRANSCRIPTION, system: g.SYSTEM_TRANSCRIPTION,
      messages: [{ role: "user", content: [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: versBase64(pdfLot) } },
        { type: "text", text: g.consigneTranscription(lot) },
      ] }],
    }),
  });
  const ms = Math.round(performance.now() - debut);
  const corps = await r.json();
  if (!r.ok) { console.log(`lot ${lot} : HTTP ${r.status} ${JSON.stringify(corps).slice(0, 300)}`); break; }
  const texte = (corps.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  const lu = g.lireTranscription(texte, lot, { complet: corps.stop_reason !== "max_tokens" });
  total.in += corps.usage?.input_tokens ?? 0; total.out += corps.usage?.output_tokens ?? 0;
  console.log(`lot ${lot.join(",")} : ${ms} ms, stop=${corps.stop_reason}, jetons in=${corps.usage?.input_tokens} out=${corps.usage?.output_tokens}, pages lues=${lu.pages.map((p: any) => `${p.page}(${p.texte.length} car.)`).join(" ")}, manquantes=${lu.manquantes}`);
  for (const p of lu.pages) pages[p.page] = p.texte;
  restantes = restantes.slice(lot.length);
}
console.log(`coût ≈ ${((total.in * 2 + total.out * 10) / 1e6).toFixed(4)} $ (Sonnet 5.5, 2 / 10 $ par M)`);
await Deno.writeTextFile(chemin.replace(/\.pdf$/, "-transcription.json"), JSON.stringify(pages, null, 2));
