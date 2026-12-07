import { createHmac } from "node:crypto";
import { deepStrictEqual, strictEqual } from "node:assert";

Deno.test("signed checkout and renewal fixtures retry safely and deduplicate paid invoices", async () => {
  const signingFixture = "whsec_test_fixture_only_never_registered";
  const env = {
    STRIPE_SECRET_KEY: "sk_test_fixture_only_never_registered",
    STRIPE_WEBHOOK_SECRET: signingFixture,
    SUPABASE_URL: "https://isolated-db.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-only",
    ZANOTELLI_INBOUND_BRIDGE_ENABLED: "true",
    ZANOTELLI_INBOUND_BRIDGE_URL: "https://production-crm-must-not-be-called.invalid",
    ZANOTELLI_INBOUND_WEBHOOK_SECRET: "fixture-only-long-enough-for-the-hmac-check",
  };
  const previousEnv = Object.fromEntries(Object.keys(env).map((key) => [key, Deno.env.get(key)]));
  for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);

  const originalFetch = globalThis.fetch;
  const originalServe = Deno.serve;
  const paymentEvents = new Map<string, Record<string, unknown>>();
  const activeSubscriptionWrites: unknown[] = [];
  const profileWrites: unknown[] = [];
  const unexpectedUrls: string[] = [];
  let failProfile = true;
  let handler: Deno.ServeHandler | undefined;

  Deno.serve = ((callback: Deno.ServeHandler) => {
    handler = callback;
  }) as typeof Deno.serve;

  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (request.method === "GET" && url.origin === "https://api.stripe.com" && url.pathname === "/v1/subscriptions/sub_renewalFixture") {
      return Response.json({
        id: "sub_renewalFixture", object: "subscription", customer: "cus_renewalFixture",
        status: "active", cancel_at_period_end: false,
        current_period_start: 1796529600, current_period_end: 1799208000,
        metadata: { user_id: "00000000-0000-4000-8000-000000000001", user_email: "fixture@example.invalid", plan_id: "pro", billing_cycle: "monthly" },
        items: { data: [{ price: { id: "price_renewalFixture" } }] },
      });
    }
    if (url.hostname !== "isolated-db.invalid") {
      unexpectedUrls.push(url.hostname);
      return Response.json({ error: "external network disabled" }, { status: 500 });
    }
    const table = url.pathname.split("/").at(-1);
    const reference = url.searchParams.get("provider_event_id")?.slice(3);
    if (request.method === "GET") return Response.json(reference && paymentEvents.has(reference) ? [paymentEvents.get(reference)] : []);
    if (request.method === "DELETE") {
      if (reference && paymentEvents.get(reference)?.status === "processing") paymentEvents.delete(reference);
      return new Response(null, { status: 204 });
    }
    const payload = await request.json();
    if (table === "payment_events") {
      const key = String(payload.provider_event_id);
      if (paymentEvents.has(key) && !url.searchParams.has("on_conflict")) {
        return Response.json({ code: "23505", message: "duplicate key" }, { status: 409 });
      }
      paymentEvents.set(key, payload);
    }
    if (table === "user_subscriptions") activeSubscriptionWrites.push(payload);
    if (table === "profiles") {
      if (failProfile) {
        failProfile = false;
        return Response.json({ code: "XX000", message: "fixture profile update failure" }, { status: 500 });
      }
      profileWrites.push(payload);
    }
    return new Response(null, { status: 204 });
  };

  try {
    await import("../functions/stripe-webhook/index.ts");
    const signedEvent = (id: string, type: string, object: Record<string, unknown>, livemode = false) => {
      const timestamp = Math.floor(Date.now() / 1000);
      const payload = JSON.stringify({ id, type, livemode, created: timestamp, data: { object } });
      const digest = createHmac("sha256", signingFixture).update(`${timestamp}.${payload}`).digest("hex");
      return handler!(new Request("https://local.invalid/webhook", {
        method: "POST", body: payload, headers: { "stripe-signature": `t=${timestamp},v1=${digest}` },
      }), {} as Deno.ServeHandlerInfo);
    };
    const deliver = (id: string, type: string, paymentStatus: string, livemode = false) =>
      signedEvent(id, type, {
        id: "cs_fixtureTest", payment_status: paymentStatus, status: "complete", currency: "brl",
        amount_total: 9750,
        metadata: {
          user_id: "00000000-0000-4000-8000-000000000001", user_email: "fixture@example.invalid",
          plan_id: "pro", conversion_path: "direct_purchase",
        },
      }, livemode);
    strictEqual((await deliver("evt_wrongmode", "checkout.session.completed", "paid", true)).status, 400);
    strictEqual((await deliver("evt_pending", "checkout.session.completed", "unpaid")).status, 200);
    strictEqual(activeSubscriptionWrites.length, 0);
    const confirm = () => deliver("evt_confirmed", "checkout.session.async_payment_succeeded", "paid");
    strictEqual((await confirm()).status, 500);
    strictEqual(paymentEvents.has("evt_confirmed"), false);
    strictEqual((await confirm()).status, 200);
    strictEqual(paymentEvents.get("evt_confirmed")?.status, "paid");
    strictEqual((await confirm()).status, 200);
    strictEqual(activeSubscriptionWrites.length, 2);
    strictEqual(profileWrites.length, 1);
    const invoice = {
      id: "in_renewalFixture", object: "invoice", billing_reason: "subscription_cycle",
      customer: "cus_renewalFixture", customer_email: "fixture@example.invalid",
      parent: { type: "subscription_details", subscription_details: { subscription: "sub_renewalFixture" } },
      currency: "brl", status: "paid", amount_paid: 9700, amount_due: 9700,
      period_start: 1796529600, period_end: 1799208000,
    };
    const beforeRenewal = activeSubscriptionWrites.length;
    strictEqual((await signedEvent("evt_open_invoice", "invoice.paid", { ...invoice, status: "open", amount_paid: 0 })).status, 500);
    strictEqual(activeSubscriptionWrites.length, beforeRenewal);
    strictEqual((await signedEvent("evt_cycle_paid", "invoice.paid", invoice)).status, 200);
    strictEqual(activeSubscriptionWrites.length, beforeRenewal + 1);
    strictEqual((await signedEvent("evt_cycle_succeeded", "invoice.payment_succeeded", invoice)).status, 200);
    strictEqual((await signedEvent("evt_cycle_paid", "invoice.paid", invoice)).status, 200);
    strictEqual(activeSubscriptionWrites.length, beforeRenewal + 1);
    strictEqual([...paymentEvents.values()].filter((value) => value.event_type === "invoice.paid.lock" && value.status === "paid").length, 1);
    deepStrictEqual(unexpectedUrls, []);
  } finally {
    Deno.serve = originalServe;
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});
