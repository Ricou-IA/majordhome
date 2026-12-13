// deno test --node-modules-dir=none --allow-env supabase/functions/_shared/mail.test.ts
// sendResendEmail avec un fetch simulé (globalThis.fetch remplacé puis rétabli) : jamais de réseau.
import { assertEquals } from "jsr:@std/assert@1";
import { sendResendEmail } from "./mail.ts";

async function entetesEnvoyes(idempotencyKey?: string): Promise<Headers> {
  const vrai = globalThis.fetch;
  let recus = new Headers();
  globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
    recus = new Headers(init?.headers);
    return Promise.resolve(new Response(JSON.stringify({ id: "re_1" }), { status: 200 }));
  }) as typeof fetch;
  try {
    const r = await sendResendEmail("cle_test", {
      from: "a@exemple.fr", to: ["b@exemple.fr"], subject: "s", html: "<p>h</p>",
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    assertEquals(r.ok, true);
    return recus;
  } finally {
    globalThis.fetch = vrai;
  }
}

Deno.test("sendResendEmail : Idempotency-Key envoyée seulement quand l'option est donnée", async () => {
  const avec = await entetesEnvoyes("mens-confirmation-1");
  assertEquals(avec.get("idempotency-key"), "mens-confirmation-1");
  assertEquals(avec.get("authorization"), "Bearer cle_test");
  const sans = await entetesEnvoyes();
  assertEquals(sans.get("idempotency-key"), null);
  assertEquals(sans.get("content-type"), "application/json");
});
