import { Cotador } from "@/components/Cotador";
import { sistemaConfigured } from "@/lib/sistemaClient";
import { vibeConfigured } from "@/lib/vibeClient";

type Props = { searchParams: Promise<{ venda?: string | string[] }> };

/** /?venda=123 is the link of the management system: the sale opens already loaded. */
export default async function Home({ searchParams }: Props) {
  const { venda } = await searchParams;
  const sistemaEnabled = sistemaConfigured();
  return (
    <Cotador
      vibeEnabled={vibeConfigured()}
      sistemaEnabled={sistemaEnabled}
      initialSale={sistemaEnabled ? (Array.isArray(venda) ? venda[0] : venda) : undefined}
    />
  );
}
