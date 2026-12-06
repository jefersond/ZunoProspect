import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

const key = ["admin", "landing-whatsapp-contact-requests"] as const;
const time = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
});

export function LandingContactRequests() {
  const cache = useQueryClient();
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const requests = useQuery({
    queryKey: key, staleTime: 0, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("landing_whatsapp_contact_requests")
        .select("id,name,email,whatsapp,consented_at")
        .eq("contact_pending", true).is("withdrawn_at", null)
        .order("consented_at", { ascending: false }).limit(30);
      if (error) throw error;
      return data;
    },
  });
  const withdrawal = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from("landing_whatsapp_contact_requests")
        .update({ withdrawn_at: new Date().toISOString(), contact_pending: false })
        .eq("id", id).select("id").maybeSingle();
      if (error || !data) throw error || new Error("Solicitação não estava pendente");
    },
    onSuccess: async () => {
      setConfirmation(null);
      await cache.invalidateQueries({ queryKey: key });
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pedidos de contato da página principal</CardTitle>
        <CardDescription>Até 30 pedidos recentes para a Zuno responder pelo WhatsApp. Nenhum envio automático.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {requests.isPending && <p role="status">Carregando pedidos…</p>}
        {requests.isError && <p role="alert">Não foi possível consultar os pedidos.</p>}
        {requests.data?.length === 0 && <p>Nenhum pedido pendente.</p>}
        {withdrawal.isError && <p role="alert">A retirada não foi confirmada. Atualize a página antes de tentar novamente.</p>}
        {requests.data?.map((record) => (
          <div key={record.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
            <div className="min-w-0 break-words text-sm">
              <p className="font-medium">{record.name}</p>
              <p>{record.email} · {record.whatsapp}</p>
              <p className="text-muted-foreground">Autorizado em {time.format(new Date(record.consented_at))} (Brasília)</p>
            </div>
            {confirmation !== record.id ? (
              <Button size="sm" variant="outline" onClick={() => { withdrawal.reset(); setConfirmation(record.id); }}>Registrar retirada</Button>
            ) : (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setConfirmation(null)} disabled={withdrawal.isPending}>Cancelar</Button>
                <Button size="sm" variant="destructive" onClick={() => withdrawal.mutate(record.id)} disabled={withdrawal.isPending}>Confirmar retirada</Button>
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
