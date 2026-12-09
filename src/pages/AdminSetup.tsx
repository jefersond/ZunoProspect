import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
type Order = { id: string; briefing: Record<string,string> | null; configuration: Record<string,string> | null };
const briefLabels = { offer: "Oferta", audience: "Público", region: "Região", goal: "Objetivo" };
const configLabels = { niche: "Nicho", region: "Região", customer_profile: "Perfil de cliente", prospecting_routine: "Rotina de prospecção" };

function OperationsOrder({ order, reload }: { order: Order; reload: () => void }) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const publish = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "");
    setBusy(true); setError("");
    try {
      const { data, error } = await supabase.rpc("publish_setup_configuration", {
        p_order_id: order.id, p_niche: value("niche"), p_region: value("region"),
        p_customer_profile: value("customer_profile"), p_prospecting_routine: value("prospecting_routine"),
      });
      if (error || !data) setError("Não consegui publicar. Confira se o pedido ainda está pago e ativo.");
      else reload();
    } catch { setError("Não consegui publicar agora."); } finally { setBusy(false); }
  };
  return <Card><CardHeader><CardTitle className="break-words">Pedido {order.id}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      {!order.briefing ? <p>Aguardando o briefing do cliente.</p> : <>
        <h2 className="font-semibold">Briefing</h2>
        <dl className="space-y-2">{Object.entries(briefLabels).map(([key,label]) =>
          <div key={key}><dt className="font-medium">{label}</dt><dd className="whitespace-pre-wrap break-words">{order.briefing?.[key]}</dd></div>
        )}</dl>
        <form className="space-y-4" onSubmit={publish}>
          <h2 className="font-semibold">{order.configuration ? "Configuração publicada" : "Configuração a publicar"}</h2>
          {Object.entries(configLabels).map(([key,label]) =>
            <label key={key} className="block space-y-1"><span>{label}</span>
              <textarea name={key} defaultValue={order.configuration?.[key]} className="block w-full min-h-20 rounded border bg-background p-2" required maxLength={5000} />
            </label>)}
          {error && <p role="alert">{error}</p>}
          <Button type="submit" disabled={busy}>{busy ? "Publicando..." : "Publicar no Setup do cliente"}</Button>
        </form>
      </>}
    </CardContent></Card>;
}

export default function AdminSetup() {
  const [orders,setOrders] = useState<Order[]>();
  const [failed,setFailed] = useState(false);
  const [version,setVersion] = useState(0);
  const reload = () => setVersion((old) => old + 1);
  useEffect(() => {
    let active = true;
    void (async () => {
      setFailed(false);
      try {
        const { data,error } = await supabase.rpc("list_setup_operations");
        if (!active) return;
        if (error) { setOrders(undefined); setFailed(true); }
        else setOrders(data as unknown as Order[]);
      } catch { if (active) { setOrders(undefined); setFailed(true); } }
    })();
    return () => { active = false; };
  }, [version]);
  return <main className="mx-auto max-w-3xl space-y-5 p-5">
    <h1 className="text-3xl font-semibold">Operações do Zuno Setup</h1>
    <p className="text-muted-foreground">Pedidos aprovados e não estornados. A configuração publicada aparece no painel privado do cliente.</p>
    {failed ? <p role="alert">Não consegui carregar os pedidos.</p> :
     !orders ? <p role="status">Carregando...</p> :
     orders.length === 0 ? <p>Nenhum pedido de Setup aprovado.</p> :
     orders.map((order) => <OperationsOrder key={order.id} order={order} reload={reload} />)}
  </main>;
}
