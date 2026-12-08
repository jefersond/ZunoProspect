import { createHmac } from "node:crypto";
import { deepStrictEqual, strictEqual } from "node:assert";

Deno.test("isolated live-mode invoice relay requires CRM acknowledgement and retries one canonical revenue reference", async () => {
  const signingFixture = "whsec_test_fixture_only_never_registered";
  const env = {
    STRIPE_SECRET_KEY: ["sk", "live", "fixture_only_never_registered"].join("_"),
    STRIPE_WEBHOOK_SECRET: signingFixture,
    SUPABASE_URL: "https://isolated-db.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-only",
    RESEND_API_KEY: "", // Never send recovery email from this fixture.
    ZANOTELLI_INBOUND_BRIDGE_ENABLED: "true",
    ZANOTELLI_INBOUND_BRIDGE_URL: "https://isolated-crm.invalid/bridge",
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
  let failProfile = false;
  const revenueRequests: Record<string, unknown>[] = [];
  let failRevenueAcknowledgement = true;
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
    if (url.origin === "https://isolated-crm.invalid" && url.pathname === "/bridge" && request.method === "POST") {
      const body = await request.text();
      const timestamp = request.headers.get("x-zuno-timestamp");
      const signature = createHmac("sha256", env.ZANOTELLI_INBOUND_WEBHOOK_SECRET).update(`${timestamp}.${body}`).digest("hex");
      strictEqual(request.headers.get("x-zuno-signature"), signature);
      const payload = JSON.parse(body) as Record<string, unknown>;
      if (payload.event_type === "technical_event") return Response.json({ status: "accepted" }, { status: 202 });
      strictEqual(payload.event_type, "revenue_event");
      revenueRequests.push(payload);
      if (failRevenueAcknowledgement) return Response.json({ status: "accepted", processing_status: "pending" }, { status: 202 });
      return Response.json({ status: "accepted", processing_status: "processed", revenue_status: "attributed" }, { status: 202 });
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
    const signedEvent = (id: string, type: string, object: Record<string, unknown>, livemode = true) => {
      const timestamp = Math.floor(Date.now() / 1000);
      const payload = JSON.stringify({ id, type, livemode, created: timestamp, data: { object } });
      const digest = createHmac("sha256", signingFixture).update(`${timestamp}.${payload}`).digest("hex");
      return handler!(new Request("https://local.invalid/webhook", {
        method: "POST", body: payload, headers: { "stripe-signature": `t=${timestamp},v1=${digest}` },
      }), {} as Deno.ServeHandlerInfo);
    };
    const invoice = {
      id: "in_renewalFixture", object: "invoice", billing_reason: "subscription_cycle",
      customer: "cus_renewalFixture", customer_email: "fixture@example.invalid",
      parent: { type: "subscription_details", subscription_details: { subscription: "sub_renewalFixture" } },
      currency: "brl", status: "paid", amount_paid: 9700, amount_due: 9700,
      period_start: 1796529600, period_end: 1799208000,
    };
    strictEqual((await signedEvent("evt_wrongmode_live", "invoice.paid", invoice, false)).status, 400);
    strictEqual((await signedEvent("evt_open_invoice_live", "invoice.paid", { ...invoice, status: "open", amount_paid: 0 })).status, 500);
    strictEqual(revenueRequests.length, 0);
    strictEqual(activeSubscriptionWrites.length, 0);

    // A genuinely failed invoice must never emit paid revenue or a paid lock.
    const failedInvoice = {
      ...invoice,
      status: "open",
      amount_paid: 0,
      amount_remaining: 9700,
      attempt_count: 1,
    };
    const fail = () => signedEvent("evt_cycle_failed_live", "invoice.payment_failed", failedInvoice);
    strictEqual((await fail()).status, 200);
    strictEqual(paymentEvents.get("evt_cycle_failed_live")?.status, "failed");
    strictEqual(revenueRequests.length, 0);
    strictEqual([...paymentEvents.values()].filter((value) => value.event_type === "invoice.paid.lock" && value.status === "paid").length, 0);
    strictEqual(activeSubscriptionWrites.length, 1);
    const failureWrite = activeSubscriptionWrites[0] as Record<string, unknown>;
    strictEqual(failureWrite.payment_status, "failed");
    strictEqual(failureWrite.subscription_status, "past_due");
    strictEqual((await fail()).status, 200);
    strictEqual(activeSubscriptionWrites.length, 1);
    strictEqual(revenueRequests.length, 0);

    const confirm = () => signedEvent("evt_cycle_paid_live", "invoice.paid", invoice);
    strictEqual((await confirm()).status, 500);
    strictEqual(revenueRequests.length, 1);
    strictEqual(paymentEvents.has("evt_cycle_paid_live"), false);
    strictEqual([...paymentEvents.values()].filter((value) => value.event_type === "invoice.paid.lock" && value.status === "paid").length, 0);

    failRevenueAcknowledgement = false;
    strictEqual((await confirm()).status, 200);
    strictEqual(revenueRequests.length, 2);
    for (const payload of revenueRequests) {
      strictEqual(payload.event_id, "stripe-invoice:in_renewalFixture");
      strictEqual(payload.idempotency_key, "revenue:stripe-invoice:in_renewalFixture");
      strictEqual(payload.status, "paid");
      strictEqual(payload.amount, 97);
      strictEqual(payload.currency, "BRL");
      strictEqual(typeof payload.email_hash, "string");
      strictEqual(JSON.stringify(payload).includes("fixture@example.invalid"), false);
    }
    strictEqual(paymentEvents.get("evt_cycle_paid_live")?.status, "paid");
    const afterPaid = activeSubscriptionWrites.length;
    strictEqual((await signedEvent("evt_cycle_succeeded_live", "invoice.payment_succeeded", invoice)).status, 200);
    strictEqual((await confirm()).status, 200);
    strictEqual(activeSubscriptionWrites.length, afterPaid);
    strictEqual(revenueRequests.length, 2);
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
