import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  buildInvoicePaidIdempotencyKey,
  confirmedStripeInvoice,
  computeUsageForPeriodTransition,
  extractSubscriptionIdFromInvoice,
  extractSubscriptionPeriod,
  isPeriodRegression,
  releaseStripeIdempotencyClaim,
  selectBestStripeSubscription,
  shouldAutoHealStripeSubscription,
  tryAcquireStripeIdempotencyClaim,
} from "../../supabase/functions/_shared/billing/stripe-renewal-sync";

import { emitZanotelliRevenueEvent } from "../../supabase/functions/_shared/zanotelli-inbound-bridge";

const REPO_ROOT = path.resolve(__dirname, "../..");

describe("Stripe Renewal Sync — Compatibilidade API 2025+ e Renovação 25/11", () => {
  it("identifica a mesma receita pela fatura paga e exige recibo concluído do CRM", async () => {
    const invoice = { id: "in_sameInvoice", status: "paid", paid: true, amount_paid: 9750, currency: "brl" };
    const receipt = confirmedStripeInvoice(invoice);
    expect(receipt).toEqual({ reference: "stripe-invoice:in_sameInvoice", amount: 97.5, currency: "BRL" });
    expect(confirmedStripeInvoice({ ...invoice, status: "open" })).toBeNull();
    expect(confirmedStripeInvoice({ ...invoice, paid: false })).toBeNull();
    expect(confirmedStripeInvoice({ ...invoice, amount_paid: 0 })).toBeNull();

    const config = { enabled: true, url: "https://bridge.example.invalid", secret: "a".repeat(40) };
    const event = { eventId: receipt!.reference, email: "fixture@example.invalid", amount: receipt!.amount, currency: receipt!.currency };
    const payloads: Record<string, unknown>[] = [];
    const deliver = (status: number, result: object) => emitZanotelliRevenueEvent(event, config, async (_url, init) => {
      payloads.push(JSON.parse(String(init?.body)));
      return Response.json(result, { status });
    });
    expect((await deliver(202, { status: "accepted" })).accepted).toBe(false);
    expect((await deliver(409, {})).accepted).toBe(false);
    expect((await deliver(202, { status: "accepted", processing_status: "processed", revenue_status: "attributed" })).accepted).toBe(true);
    expect((await deliver(409, { status: "duplicate" })).accepted).toBe(true);
    expect(new Set(payloads.map((item) => item.idempotency_key))).toEqual(new Set(["revenue:stripe-invoice:in_sameInvoice"]));
  });

  it("extrai subscription_id de Invoice no formato clássico e no formato Stripe API 2025-03-31.basil+", () => {
    expect(
      extractSubscriptionIdFromInvoice({ subscription: "sub_classic_123" }),
    ).toBe("sub_classic_123");

    expect(
      extractSubscriptionIdFromInvoice({
        subscription: { id: "sub_expanded_456" },
      }),
    ).toBe("sub_expanded_456");

    expect(
      extractSubscriptionIdFromInvoice({
        parent: {
          type: "subscription_details",
          subscription_details: {
            subscription: "sub_basil_parent_789",
          },
        },
      }),
    ).toBe("sub_basil_parent_789");

    expect(
      extractSubscriptionIdFromInvoice({
        lines: {
          data: [
            {
              parent: {
                type: "subscription_item_details",
                subscription_item_details: {
                  subscription: "sub_basil_line_999",
                },
              },
            },
          ],
        },
      }),
    ).toBe("sub_basil_line_999");

    expect(extractSubscriptionIdFromInvoice({})).toBeNull();
  });

  it("extrai período da assinatura sem lançar RangeError mesmo quando raiz está ausente (API 2025+)", () => {
    const startSec = Math.floor(Date.parse("2026-11-25T09:20:07Z") / 1000);
    const endSec = Math.floor(Date.parse("2026-12-25T09:20:07Z") / 1000);

    const fromRoot = extractSubscriptionPeriod({
      current_period_start: startSec,
      current_period_end: endSec,
    });
    expect(fromRoot.source).toBe("subscription_root");
    expect(fromRoot.periodStartIso).toBe("2026-11-25T09:20:07.000Z");
    expect(fromRoot.periodEndIso).toBe("2026-12-25T09:20:07.000Z");

    const fromItem = extractSubscriptionPeriod({
      items: {
        data: [
          {
            current_period_start: startSec,
            current_period_end: endSec,
          },
        ],
      },
    });
    expect(fromItem.source).toBe("subscription_item");
    expect(fromItem.periodStartIso).toBe("2026-11-25T09:20:07.000Z");
    expect(fromItem.periodEndIso).toBe("2026-12-25T09:20:07.000Z");

    const fromInvoice = extractSubscriptionPeriod(
      {},
      {
        invoice: {
          lines: {
            data: [{ period: { start: startSec, end: endSec } }],
          },
        },
      },
    );
    expect(fromInvoice.source).toBe("invoice_line");
    expect(fromInvoice.periodStartIso).toBe("2026-11-25T09:20:07.000Z");
    expect(fromInvoice.periodEndIso).toBe("2026-12-25T09:20:07.000Z");

    const fallback = extractSubscriptionPeriod(
      {},
      { billingCycle: "monthly", now: new Date("2026-11-25T09:20:07.000Z") },
    );
    expect(fallback.source).toBe("fallback");
    expect(fallback.periodStartIso).toBe("2026-11-25T09:20:07.000Z");
    expect(fallback.periodEndIso).toBe("2026-12-25T09:20:07.000Z");
  });

  it("reseta uso mensal na virada de ciclo pago (renovação 25/11) e preserva uso em replay idempotente", () => {
    const staleSubscriberBeforeRenewal = {
      leads_used_this_month: 245,
      ai_used_this_month: 32,
      current_period_start: "2026-06-18T09:20:11.140Z",
      current_period_end: "2026-07-18T09:20:11.140Z",
      subscription_status: "active",
      stripe_subscription_id: "sub_pro_renewal_25_11",
    };

    const renewed = computeUsageForPeriodTransition(
      staleSubscriberBeforeRenewal,
      "2026-11-25T09:20:07.000Z",
      "active",
      "sub_pro_renewal_25_11",
    );
    expect(renewed).toEqual({ leadsUsed: 0, aiUsed: 0, resetForNewCycle: true });

    const alreadyInCurrentCycle = {
      leads_used_this_month: 40,
      ai_used_this_month: 8,
      current_period_start: "2026-11-25T09:20:07.000Z",
      current_period_end: "2026-12-25T09:20:07.000Z",
      subscription_status: "active",
      stripe_subscription_id: "sub_pro_renewal_25_11",
    };

    const replayed = computeUsageForPeriodTransition(
      alreadyInCurrentCycle,
      "2026-11-25T09:20:07.000Z",
      "active",
      "sub_pro_renewal_25_11",
    );
    expect(replayed).toEqual({ leadsUsed: 40, aiUsed: 8, resetForNewCycle: false });

    const pastDueEvent = computeUsageForPeriodTransition(
      staleSubscriberBeforeRenewal,
      "2026-11-25T09:20:07.000Z",
      "past_due",
      "sub_pro_renewal_25_11",
    );
    expect(pastDueEvent).toEqual({ leadsUsed: 245, aiUsed: 32, resetForNewCycle: false });
  });

  it("prioriza active > trialing > past_due e impede downgrade indevido de past_due para Free", () => {
    const onlyPastDue = selectBestStripeSubscription([
      { id: "sub_canceled", status: "canceled", created: 200 },
      { id: "sub_past_due", status: "past_due", created: 100 },
    ]);
    expect(onlyPastDue?.id).toBe("sub_past_due");

    const activeBeatsPastDue = selectBestStripeSubscription([
      { id: "sub_past_due", status: "past_due", created: 300 },
      { id: "sub_active", status: "active", created: 200 },
      { id: "sub_trial", status: "trialing", created: 400 },
    ]);
    expect(activeBeatsPastDue?.id).toBe("sub_active");

    const allCanceled = selectBestStripeSubscription([
      { id: "sub_c1", status: "canceled", created: 100 },
      { id: "sub_c2", status: "incomplete_expired", created: 200 },
    ]);
    expect(allCanceled).toBeNull();
  });

  it("aciona auto-healing para trial vencido e para assinatura Stripe ativa/past_due com período local defasado", () => {
    const now = new Date("2026-11-24T18:00:00Z");

    expect(
      shouldAutoHealStripeSubscription(
        {
          billing_provider: "stripe",
          subscription_status: "active",
          current_period_end: "2026-07-18T09:20:11Z",
        },
        now,
      ),
    ).toBe(true);

    expect(
      shouldAutoHealStripeSubscription(
        {
          billing_provider: "stripe",
          subscription_status: "active",
          current_period_end: "2026-12-10T22:56:31Z",
        },
        now,
      ),
    ).toBe(false);

    expect(
      shouldAutoHealStripeSubscription(
        {
          billing_provider: "stripe",
          subscription_status: "past_due",
          current_period_end: "2026-11-10T22:56:31Z",
        },
        now,
      ),
    ).toBe(true);

    expect(
      shouldAutoHealStripeSubscription(
        {
          billing_provider: "mercado_pago",
          subscription_status: "active",
          current_period_end: "2026-07-18T09:20:11Z",
        },
        now,
      ),
    ).toBe(false);
  });

  it("garante idempotência concorrente entre invoice.paid e invoice.payment_succeeded para a mesma fatura e libera lock em falha", async () => {
    const uniqueIndex = new Map<string, { status: string }>();
    const mockAdmin = {
      from: (_table: string) => ({
        insert: async (row: Record<string, unknown>) => {
          const key = `${row.provider}:${row.provider_event_id}`;
          if (uniqueIndex.has(key)) {
            return { error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          }
          uniqueIndex.set(key, { status: String(row.status || "processing") });
          return { error: null };
        },
        delete: () => ({
          eq: (_c1: string, provider: string) => ({
            eq: (_c2: string, providerEventId: string) => ({
              eq: async (_c3: string, status: string) => {
                const key = `${provider}:${providerEventId}`;
                const cur = uniqueIndex.get(key);
                if (cur && cur.status === status) uniqueIndex.delete(key);
                return { error: null };
              },
            }),
          }),
        }),
      }),
    };

    const invoiceKey = buildInvoicePaidIdempotencyKey("in_renewal_25_11_2026");
    expect(invoiceKey).toBe("invoice_paid:in_renewal_25_11_2026");

    // Simula entregas concorrentes de invoice.paid e invoice.payment_succeeded para a mesma fatura
    const [claimA, claimB] = await Promise.all([
      tryAcquireStripeIdempotencyClaim(mockAdmin, {
        providerEventId: invoiceKey,
        eventType: "invoice.paid.lock",
        eventData: { source_event_type: "invoice.paid", source_event_id: "evt_paid_1" },
      }),
      tryAcquireStripeIdempotencyClaim(mockAdmin, {
        providerEventId: invoiceKey,
        eventType: "invoice.paid.lock",
        eventData: { source_event_type: "invoice.payment_succeeded", source_event_id: "evt_succ_1" },
      }),
    ]);

    const acquiredCount = [claimA, claimB].filter((c) => c.acquired).length;
    const duplicateCount = [claimA, claimB].filter((c) => c.duplicate).length;
    expect(acquiredCount).toBe(1);
    expect(duplicateCount).toBe(1);

    // Em falha antes de concluir, libera o lock processing para permitir retry legítimo do Stripe
    await releaseStripeIdempotencyClaim(mockAdmin, invoiceKey);
    const retryClaim = await tryAcquireStripeIdempotencyClaim(mockAdmin, {
      providerEventId: invoiceKey,
      eventType: "invoice.paid.lock",
    });
    expect(retryClaim.acquired).toBe(true);
    expect(retryClaim.duplicate).toBe(false);
  });

  it("impede regressão de período e reset duplicado de cotas quando chega webhook atrasado fora de ordem", () => {
    const alreadyRenewedCycle = {
      leads_used_this_month: 55,
      ai_used_this_month: 7,
      current_period_start: "2026-11-25T09:20:07.000Z",
      current_period_end: "2026-12-25T09:20:07.000Z",
      subscription_status: "active",
      stripe_subscription_id: "sub_pro_renewal_25_11",
    };

    expect(
      isPeriodRegression(alreadyRenewedCycle, "2026-10-25T09:20:07.000Z", "sub_pro_renewal_25_11"),
    ).toBe(true);

    // Mesmo se um webhook antigo chegar atrasado, nunca zera o uso do ciclo atual
    const outOfOrderUsage = computeUsageForPeriodTransition(
      alreadyRenewedCycle,
      "2026-10-25T09:20:07.000Z",
      "active",
      "sub_pro_renewal_25_11",
    );
    expect(outOfOrderUsage).toEqual({ leadsUsed: 55, aiUsed: 7, resetForNewCycle: false });
  });
});

describe("Blindagem de Segurança Stripe — .tmp/, Workflow e Edge Functions", () => {
  it("não mantém nenhum arquivo temporário rastreado sob .tmp/", () => {
    const trackedTmp = execFileSync("git", ["ls-files", "--", ".tmp"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    }).trim();
    expect(trackedTmp).toBe("");
  });

  it("nenhuma Edge Function referencia o segredo duplicado Stripe_secret_key_nova", () => {
    const functionsDir = path.join(REPO_ROOT, "supabase", "functions");
    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (entry.isFile() && /\.(ts|js|mjs|cjs)$/.test(entry.name)) files.push(full);
      }
      return files;
    };

    const hits: string[] = [];
    for (const file of walk(functionsDir)) {
      const content = fs.readFileSync(file, "utf8");
      if (/stripe_secret_key_nova/i.test(content)) {
        hits.push(path.relative(REPO_ROOT, file));
      }
    }
    expect(hits).toEqual([]);
  });

  it("reforça o workflow stripe-secret-guard.yml contra .tmp/, sk_live_, rk_live_ e whsec_", () => {
    const workflow = fs.readFileSync(
      path.join(REPO_ROOT, ".github", "workflows", "stripe-secret-guard.yml"),
      "utf8",
    );
    expect(workflow).toContain("git ls-files -- .tmp");
    expect(workflow).toContain("stripe-live-key");
    expect(workflow).toContain("stripe-webhook-secret");
    expect(workflow).toContain("whsec_");
    expect(workflow).toContain("never print matched text or credential values");
  });

  it("stripe-webhook e check-subscription usam helpers seguros de renovação e idempotência", () => {
    const webhookSrc = fs.readFileSync(
      path.join(REPO_ROOT, "supabase", "functions", "stripe-webhook", "index.ts"),
      "utf8",
    );
    expect(webhookSrc).toContain("extractSubscriptionIdFromInvoice");
    expect(webhookSrc).toContain("extractSubscriptionPeriod");
    expect(webhookSrc).toContain("computeUsageForPeriodTransition");
    expect(webhookSrc).toContain("buildInvoicePaidIdempotencyKey");
    expect(webhookSrc).toContain("tryAcquireStripeIdempotencyClaim");
    expect(webhookSrc).toContain("releaseStripeIdempotencyClaim");
    expect(webhookSrc).toContain("isPeriodRegression");
    expect(webhookSrc).toContain('billing_provider: "stripe"');
    expect(webhookSrc).toContain("stripe_price_id: resolvedStripePriceId");

    const checkSubSrc = fs.readFileSync(
      path.join(REPO_ROOT, "supabase", "functions", "check-subscription", "index.ts"),
      "utf8",
    );
    expect(checkSubSrc).toContain("selectBestStripeSubscription");
    expect(checkSubSrc).toContain("extractSubscriptionPeriod");
    expect(checkSubSrc).toContain("stripe.subscriptions.retrieve(existingSub.stripe_subscription_id)");
  });
});
